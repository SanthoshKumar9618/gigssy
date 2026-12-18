import React, { useEffect, useState } from "react";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PhotoTile } from "../../src/components/PhotoTile";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useKycStatus } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { formatUtcToIst } from "../../src/lib/format";
import {
  hostedStartFailure,
  KYC_CONSENT_VERSION,
  KYC_RETURN_PATH,
  missingForSubmit,
  nextPollDelay,
  progressLabel,
  rejectText,
  uploadPlan,
  type Slot,
} from "../../src/lib/kyc";
import { pickPhoto, uploadPhoto, UploadFailed } from "../../src/media/upload";
import { colors, radii, shadows, spacing } from "../../src/theme/tokens";
import {
  BadgeCheck,
  Clock,
  CircleCheck,
  FileText,
  IdCard,
  Lock,
  RefreshCw,
  ScanFace,
  ShieldCheck,
} from "../../src/ui/icons";
import { Badge, Button, Card, Checkbox, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { type StringKey, translate, useT } from "../../src/i18n";

type IdType = "pan" | "driving_licence" | "voter_id" | "aadhaar";

// PAN is a name, not a word: the same in every language.
const ID_TYPES: { code: IdType; label: StringKey | "PAN" }[] = [
  { code: "pan", label: "PAN" },
  { code: "driving_licence", label: "kyc.dl" },
  { code: "voter_id", label: "kyc.voter" },
  { code: "aadhaar", label: "kyc.aadhaar" },
];

const EMPTY: Record<Slot, string | null> = { front: null, back: null, selfie: null, business: null };

function PhotoSlot({
  label,
  hint,
  uri,
  onPick,
  selfie,
  icon,
}: {
  label: string;
  hint?: string;
  uri: string | null;
  onPick: (uri: string) => void;
  selfie?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <Card>
      <PhotoTile
        label={label}
        hint={hint}
        uri={uri}
        icon={icon}
        aspectRatio={selfie ? 1 : 1.6}
        onCamera={() => void pickPhoto("camera", selfie).then((u) => u && onPick(u))}
        onGallery={selfie ? undefined : () => void pickPhoto("library").then((u) => u && onPick(u))}
      />
    </Card>
  );
}

/** U6: a decided or waiting check, as one calm status card with a big icon. */
function StatusHero({
  tone,
  icon,
  badge,
  children,
}: {
  tone: "teal" | "amber" | "coral";
  icon: React.ReactNode;
  badge: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <View style={[styles.bigIcon, { backgroundColor: SOFT[tone] }]}>
        {icon}
      </View>
      <Badge label={badge} tone={tone} />
      {children}
    </Card>
  );
}

const SOFT = { teal: colors.tealSoft, amber: colors.amberSoft, coral: colors.coralSoft };

function uploadMessage(err: unknown): string {
  if (err instanceof UploadFailed) {
    if (err.status === 413) return translate("kyc.tooLarge");
    if (err.status === 403) return translate("kyc.linkExpired");
    return translate("kyc.uploadFailed");
  }
  return friendlyMessage(err);
}

/**
 * KYC (F1, K2): agree to the check, then "Verify with DigiLocker" (recommended: the provider's page
 * checks a DigiLocker document, a live selfie and the face match) or "Use ID photos instead"
 * (ID type, photos of the ID and a selfie, a reviewer decides).
 *
 * Every result screen comes from GET /v1/kyc/status, never from the browser coming back: anyone
 * can open the return link, only the provider's signed webhook changes the status on the server.
 *   pending   -> "Finishing verification…", asks again with growing waits, "Check again"
 *   approved  -> verified;  in_review -> a person checks;  rejected -> the reason + "Try again"
 *   none      -> the choice again (the person cancelled on the provider's page)
 *
 * `first=1`: the last step of a new sign-up. It can be left for later (the server still refuses
 * posting and applying without a verified ID), and after sending, the app opens while staff check.
 */
export default function KycScreen() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const first = useLocalSearchParams<{ first?: string }>().first === "1";
  const openApp = () => router.replace("/(tabs)/feed");
  const queryClient = useQueryClient();
  const status = useKycStatus();
  const [idType, setIdType] = useState<IdType>("pan");
  const [last4, setLast4] = useState("");
  const [photos, setPhotos] = useState<Record<Slot, string | null>>(EMPTY);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null: decided by the last result (photos after a photo rejection, else the choice).
  const [mode, setMode] = useState<"choice" | "photos" | null>(null);
  const [hostedError, setHostedError] = useState<{ message: string; offerPhotos: boolean } | null>(null);
  const [pollAttempt, setPollAttempt] = useState(0);

  const s = status.data;
  const pending = s?.status === "pending";

  // While the provider's result is on its way: ask the server again, waiting longer each time.
  const { refetch } = status;
  useEffect(() => {
    if (!pending) return;
    const wait = nextPollDelay(pollAttempt);
    if (wait == null) return;
    const timer = setTimeout(() => {
      void refetch().finally(() => setPollAttempt((a) => a + 1));
    }, wait);
    return () => clearTimeout(timer);
  }, [pending, pollAttempt, refetch]);

  const recordConsent = () =>
    // DPDP: record the consent first, so nothing is processed without it.
    api.post("/v1/me/consents", { body: { purpose: "kyc_processing", version: KYC_CONSENT_VERSION } });

  const hosted = useMutation({
    mutationFn: async () => {
      await recordConsent();
      const started = await api.post("/v1/kyc/hosted/start");
      // The page sends the person back to gigssy://kyc/done; whatever the browser says,
      // the status below is asked from the server.
      await WebBrowser.openAuthSessionAsync(started.verify_url, Linking.createURL(KYC_RETURN_PATH));
    },
    onSuccess: () => setPollAttempt(0),
    onError: (err) => {
      const f = hostedStartFailure(err);
      setHostedError({ message: f.message, offerPhotos: f.offerPhotos });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.kyc });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });

  const startHosted = () => {
    setHostedError(null);
    hosted.mutate();
  };
  const checkAgain = () => {
    setPollAttempt(0);
    void status.refetch();
  };
  const usePhotos = () => {
    setHostedError(null);
    setMode("photos");
  };

  const setPhoto = (slot: Slot) => (uri: string) => setPhotos((p) => ({ ...p, [slot]: uri }));

  const submit = useMutation({
    mutationFn: async () => {
      await recordConsent();
      const plan = uploadPlan(photos);
      const ids: Partial<Record<Slot, string>> = {};
      for (const [i, item] of plan.entries()) {
        setProgress(progressLabel(i, plan.length));
        ids[item.slot] = await uploadPhoto(item.uri, item.purpose);
      }
      setProgress(progressLabel(plan.length, plan.length));
      return api.post("/v1/kyc/submissions", {
        body: {
          id_type: idType,
          id_last4: last4.toUpperCase(),
          front_media_id: ids.front!,
          back_media_id: ids.back ?? null,
          selfie_media_id: ids.selfie!,
          business_proof_media_id: ids.business ?? null,
        },
      });
    },
    onSuccess: (res) => {
      queryClient.setQueryData(queryKeys.kyc, res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      setPhotos(EMPTY);
    },
    onError: (err) => setError(uploadMessage(err)),
    onSettled: () => setProgress(null),
  });

  if (status.isPending) return <LoadingState label={t("kyc.checking")} />;
  if (failedToLoad(status) || !s) {
    return <ErrorState message={friendlyMessage(status.error)} onRetry={() => void status.refetch()} />;
  }
  const isHosted = s.method === "hosted";

  if (s.status === "approved") {
    return (
      <Screen scroll>
        <Text variant="title">{t("kyc.title")}</Text>
        <StatusHero tone="teal" icon={<CircleCheck color={colors.tealInk} size={30} />} badge={t("kyc.verified")}>
          <Text variant="body">{t("kyc.verifiedBody")}</Text>
          {isHosted ? (
            <Text variant="caption" color="tealInk">
              {t("kyc.verifiedHosted")}
            </Text>
          ) : null}
          {s.decided_at ? (
            <Text variant="caption" color="inkMuted">
              {t("kyc.verifiedAt", { when: formatUtcToIst(s.decided_at) })}
            </Text>
          ) : null}
        </StatusHero>
        {first ? <Button title={t("kyc.openApp")} variant="accent" block onPress={openApp} /> : null}
      </Screen>
    );
  }

  if (s.status === "in_review") {
    return (
      <Screen scroll>
        <Text variant="title">{t("kyc.title")}</Text>
        <StatusHero tone="amber" icon={<Clock color={colors.amberInk} size={30} />} badge={t("kyc.inReview")}>
          <Text variant="body">{isHosted ? t("kyc.hostedReviewBody") : t("kyc.inReviewBody")}</Text>
          {s.submitted_at ? (
            <Text variant="caption" color="inkMuted">
              {t("kyc.submittedAt", { when: formatUtcToIst(s.submitted_at) })}
            </Text>
          ) : null}
          <Button
            title={t("unlock.checkAgain")}
            variant="secondary"
            block
            loading={status.isFetching}
            onPress={() => void status.refetch()}
          />
        </StatusHero>
        {first ? <Button title={t("kyc.openApp")} variant="accent" block onPress={openApp} /> : null}
      </Screen>
    );
  }

  if (pending) {
    const stillWaiting = nextPollDelay(pollAttempt) == null;
    return (
      <Screen scroll>
        <Text variant="title">{t("kyc.title")}</Text>
        <StatusHero tone="amber" icon={<RefreshCw color={colors.amberInk} size={30} />} badge={t("kyc.finishing")}>
          <Text variant="body" accessibilityLiveRegion="polite">
            {stillWaiting ? t("kyc.finishingSlow") : t("kyc.finishingBody")}
          </Text>
          <Button
            title={t("unlock.checkAgain")}
            variant="secondary"
            block
            loading={status.isFetching}
            onPress={checkAgain}
          />
        </StatusHero>
        <Text variant="caption" color="inkMuted">
          {t("kyc.finishingHelp")}
        </Text>
        {hostedError ? (
          <Text variant="caption" color="coralInk" accessibilityRole="alert">
            {hostedError.message}
          </Text>
        ) : null}
        <Button
          title={t("kyc.openAgain")}
          variant="secondary"
          block
          loading={hosted.isPending}
          onPress={startHosted}
        />
        {first ? <Button title={t("kyc.later")} variant="ghost" block onPress={openApp} /> : null}
      </Screen>
    );
  }

  const rejected = s.status === "rejected";
  const view = mode ?? (rejected && !isHosted ? "photos" : "choice");

  if (view === "choice") {
    return (
      <View style={styles.fill}>
        <Screen scroll edges={[]}>
          {rejected ? (
            <StatusHero tone="coral" icon={<RefreshCw color={colors.coralInk} size={30} />} badge={t("kyc.retryRequired")}>
              <Text variant="body">{rejectText(s.reject_reason)}</Text>
              {s.decided_at ? (
                <Text variant="caption" color="inkMuted">
                  {t("kyc.checkedAt", { when: formatUtcToIst(s.decided_at) })}
                </Text>
              ) : null}
            </StatusHero>
          ) : (
            <View style={styles.privacy}>
              <ShieldCheck color={colors.tealInk} size={22} />
              <Text variant="caption" color="tealInk" style={styles.flex}>
                {t("kyc.intro")}
              </Text>
            </View>
          )}

          <Checkbox label={t("kyc.consent")} checked={consent} onChange={setConsent} />

          <Card>
            <View style={styles.optionHead}>
              <BadgeCheck color={colors.tealInk} size={22} />
              <Text variant="heading" style={styles.flex}>
                {t("kyc.hostedTitle")}
              </Text>
              <Badge label={t("kyc.recommended")} tone="teal" />
            </View>
            <Text variant="body">{t("kyc.hostedBody")}</Text>
            <View style={styles.privacy}>
              <Lock color={colors.tealInk} size={16} />
              <Text variant="caption" color="tealInk" style={styles.flex}>
                {t("kyc.hostedPrivacy")}
              </Text>
            </View>
          </Card>

          {hostedError ? (
            <Text variant="caption" color="coralInk" accessibilityRole="alert">
              {hostedError.message}
            </Text>
          ) : null}
        </Screen>
        <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
          {!consent ? (
            <Text variant="caption" color="inkMuted">
              {t("kyc.missConsent")}
            </Text>
          ) : null}
          <Button
            title={rejected ? t("kyc.tryAgain") : t("kyc.hostedStart")}
            variant={hostedError?.offerPhotos ? "secondary" : "accent"}
            block
            disabled={!consent}
            loading={hosted.isPending}
            onPress={startHosted}
          />
          <Button
            title={t("kyc.usePhotos")}
            variant={hostedError?.offerPhotos ? "accent" : "ghost"}
            block
            disabled={hosted.isPending}
            onPress={usePhotos}
          />
          {first ? (
            <Button title={t("kyc.later")} variant="ghost" block disabled={hosted.isPending} onPress={openApp} />
          ) : null}
        </View>
      </View>
    );
  }

  const missing = missingForSubmit(last4, photos, consent);

  return (
    <View style={styles.fill}>
      <Screen scroll edges={[]}>
        <Button title={t("kyc.useHosted")} variant="ghost" onPress={() => setMode("choice")} />
        {s.status === "rejected" ? (
          <Card>
            <Badge label={t("kyc.notAccepted")} tone="coral" />
            <Text variant="body">{rejectText(s.reject_reason)}</Text>
            {s.decided_at ? (
              <Text variant="caption" color="inkMuted">
                {t("kyc.checkedAt", { when: formatUtcToIst(s.decided_at) })}
              </Text>
            ) : null}
          </Card>
        ) : (
          <View style={styles.privacy}>
            <ShieldCheck color={colors.tealInk} size={22} />
            <Text variant="caption" color="tealInk" style={styles.flex}>
              {t("kyc.intro")}
            </Text>
          </View>
        )}

        <Text variant="label" color="inkMuted">
          {t("kyc.idType")}
        </Text>
        <View style={styles.chips}>
          {ID_TYPES.map((it) => (
            <Chip
              key={it.code}
              label={it.label === "PAN" ? "PAN" : t(it.label)}
              selected={idType === it.code}
              onPress={() => setIdType(it.code)}
            />
          ))}
        </View>

        <TextField
          label={t("kyc.last4")}
          value={last4}
          onChangeText={(v) => setLast4(v.replace(/[^0-9a-z]/gi, ""))}
          maxLength={4}
          autoCapitalize="characters"
        />

        <PhotoSlot
          label={t("kyc.front")}
          hint={t("kyc.frontHint")}
          uri={photos.front}
          onPick={setPhoto("front")}
          icon={<IdCard color={colors.tealInk} size={18} />}
        />
        <PhotoSlot
          label={t("kyc.back")}
          uri={photos.back}
          onPick={setPhoto("back")}
          icon={<IdCard color={colors.tealInk} size={18} />}
        />
        <PhotoSlot
          label={t("kyc.selfie")}
          hint={t("kyc.selfieHint")}
          selfie
          uri={photos.selfie}
          onPick={setPhoto("selfie")}
          icon={<ScanFace color={colors.tealInk} size={18} />}
        />
        <PhotoSlot
          label={t("kyc.business")}
          hint={t("kyc.businessHint")}
          uri={photos.business}
          onPick={setPhoto("business")}
          icon={<FileText color={colors.tealInk} size={18} />}
        />

        <Checkbox label={t("kyc.consent")} checked={consent} onChange={setConsent} />
        {/* U6: the privacy promise next to the consent, in a teal strip. */}
        <View style={styles.privacy}>
          <Lock color={colors.tealInk} size={16} />
          <Text variant="caption" color="tealInk" style={styles.flex}>
            {t("kyc.privacy")}
          </Text>
        </View>

        {error ? (
          <Text variant="caption" color="coralInk" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </Screen>
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        {progress ? (
          <Text variant="caption" color="inkMuted" accessibilityLiveRegion="polite">
            {progress}
          </Text>
        ) : missing ? (
          <Text variant="caption" color="inkMuted">
            {missing}
          </Text>
        ) : null}
        <Button
          title={s.status === "rejected" ? t("kyc.submitAgain") : t("kyc.submit")}
          variant="accent"
          block
          disabled={missing != null}
          loading={submit.isPending}
          onPress={() => {
            setError(null);
            submit.mutate();
          }}
        />
        {first ? (
          <Button title={t("kyc.later")} variant="ghost" block disabled={submit.isPending} onPress={openApp} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  optionHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  fill: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  bigIcon: { width: 56, height: 56, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  privacy: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
  bar: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    ...shadows.card,
  },
});
