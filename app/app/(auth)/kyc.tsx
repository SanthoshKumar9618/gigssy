import React, { useEffect, useState } from "react";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { PhotoTile } from "../../src/components/PhotoTile";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useKycStatus } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { forgetReturn, isPosting, savedReturn } from "../../src/lib/idReturn";
import { formatUtcToIst } from "../../src/lib/format";
import {
  endedText,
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
import { colors, radii, spacing } from "../../src/theme/tokens";
import {
  BadgeCheck,
  CircleCheck,
  FileText,
  IdCard,
  Lock,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
} from "../../src/ui/icons";
import { Badge, BottomBar, Button, Card, Checkbox, Chip, ErrorState, LoadingState, Screen, Text, TextField, TextLink, TicketDivider } from "../../src/ui";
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

type SlotProps = {
  label: string;
  hint?: string;
  uri: string | null;
  onPick: (uri: string) => void;
  selfie?: boolean;
  compact?: boolean;
  icon?: React.ReactNode;
};

function PhotoSlot({ onPick, selfie, ...tile }: SlotProps) {
  return (
    <PhotoTile
      {...tile}
      onCamera={() => void pickPhoto("camera", selfie).then((u) => u && onPick(u))}
      onGallery={selfie ? undefined : () => void pickPhoto("library").then((u) => u && onPick(u))}
    />
  );
}

/** A decided or waiting check: icon and state on top, what it means, and the dates under a tear line. */
function StatusHero({
  tone,
  icon,
  badge,
  title,
  meta,
  children,
}: {
  tone: "teal" | "amber" | "coral";
  icon: React.ReactNode;
  badge: string;
  title?: string;
  meta?: string | null;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <View style={styles.heroHead}>
        <View style={[styles.bigIcon, { backgroundColor: SOFT[tone] }]}>{icon}</View>
        <Badge label={badge} tone={tone} />
      </View>
      {title ? <Text variant="heading">{title}</Text> : null}
      {children}
      {meta ? (
        <>
          <TicketDivider bleed={spacing.md + 2} />
          <Text variant="caption" color="inkMuted">
            {meta}
          </Text>
        </>
      ) : null}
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
 * KYC (F1, K2): agree to the check, then "Verify with DigiLocker" (recommended: a selfie here, then
 * the Aadhaar on the provider's page; the server compares the faces) or "Use ID photos instead"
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
  const router = useRouter();
  const first = useLocalSearchParams<{ first?: string }>().first === "1";
  const openApp = () => router.replace("/allow-notifications" as Href); // the last sign-up step
  const goHome = () => router.replace("/(tabs)/feed");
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

  // A refused selfie must not be sent a second time: the next try takes a new one.
  const refusedId = s?.status === "rejected" ? s.submission_id : null;
  useEffect(() => {
    if (refusedId) setPhotos((p) => ({ ...p, selfie: null }));
  }, [refusedId]);

  // A new answer here changes what the rest of the app allows (posting, applying, the reminder).
  const answer = s?.status;
  useEffect(() => {
    if (answer) void queryClient.invalidateQueries({ queryKey: queryKeys.me });
  }, [answer, queryClient]);

  // Verified: offer the gig the person came from, once. Read here and not from the pages below,
  // which are gone if the phone closed the app during the check.
  const [cameFrom, setCameFrom] = useState<string | null>(null);
  useEffect(() => {
    if (answer !== "approved") return;
    let alive = true;
    void savedReturn().then((path) => {
      if (!alive) return;
      setCameFrom(path);
      void forgetReturn();
    });
    return () => {
      alive = false;
    };
  }, [answer]);
  // Opened from a link or an alert there is no page to go back to, and so no back arrow.
  const deadEnd = !first && !router.canGoBack();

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
      const selfie = await uploadPhoto(photos.selfie!, "kyc_selfie");
      const started = await api.post("/v1/kyc/hosted/start", { body: { selfie_media_id: selfie } });
      // The page sends the person back to gigssy://kyc/done; whatever the browser says,
      // the status below is asked from the server.
      await WebBrowser.openAuthSessionAsync(started.verify_url, Linking.createURL(KYC_RETURN_PATH));
    },
    onSuccess: () => {
      setPollAttempt(0);
      setMode(null); // show the result screen
    },
    onError: (err) => {
      if (err instanceof UploadFailed) {
        setHostedError({ message: uploadMessage(err), offerPhotos: false });
        return;
      }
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
  // "Submitted 22 Dec, 9:10 am · Aadhaar": the server never sends the last 4 characters back.
  const idLabel = ID_TYPES.find((x) => x.code === s.id_type)?.label;
  const when = (key: StringKey, at: string | null | undefined) =>
    at
      ? [t(key, { when: formatUtcToIst(at) }), idLabel && (idLabel === "PAN" ? idLabel : t(idLabel))].filter(Boolean).join(" · ")
      : null;

  if (s.status === "approved") {
    return (
      <Screen scroll>
        <StatusHero tone="teal" icon={<CircleCheck color={colors.tealInk} size={24} />} badge={t("kyc.verified")} meta={when("kyc.verifiedAt", s.decided_at)}>
          <Text variant="body">{t("kyc.verifiedBody")}</Text>
          {isHosted ? (
            <Text variant="caption" color="tealInk">
              {t("kyc.verifiedHosted")}
            </Text>
          ) : null}
        </StatusHero>
        {!first && cameFrom ? (
          <Button
            title={t(isPosting(cameFrom) ? "idr.toPost" : "idr.toGig")}
            variant="accent"
            block
            onPress={() => {
              // Back to that page if it is still open underneath. After a restart nothing is:
              // put the home page there first, so the gig has a way back.
              if (!deadEnd) return router.dismissTo(cameFrom as Href);
              goHome();
              router.push(cameFrom as Href);
            }}
          />
        ) : null}
        {first || (deadEnd && !cameFrom) ? <Button title={t("kyc.openApp")} variant="accent" block onPress={first ? openApp : goHome} /> : null}
      </Screen>
    );
  }

  if (s.status === "in_review") {
    return (
      <Screen scroll>
        <StatusHero tone="amber" icon={<IdCard color={colors.amberInk} size={24} />} badge={t("kyc.inReview")} title={t("kyc.reviewTitle")} meta={when("kyc.submittedAt", s.submitted_at)}>
          <Text variant="body">{isHosted ? t("kyc.hostedReviewBody") : t("kyc.inReviewBody")}</Text>
          <Button
            title={t("unlock.checkAgain")}
            variant="secondary"
            block
            loading={status.isFetching}
            onPress={() => void status.refetch()}
          />
        </StatusHero>
        {first || deadEnd ? <Button title={t("kyc.openApp")} variant="accent" block onPress={first ? openApp : goHome} /> : null}
      </Screen>
    );
  }

  if (pending && mode == null) {
    const stillWaiting = nextPollDelay(pollAttempt) == null;
    return (
      <Screen scroll>
        <StatusHero tone="amber" icon={<RefreshCw color={colors.amberInk} size={24} />} badge={t("kyc.finishing")}>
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
          // After an app restart the selfie is gone (and so is the tick): back to that step.
          onPress={photos.selfie ? startHosted : () => setMode("choice")}
        />
        <Button title={t("kyc.usePhotos")} variant="ghost" block disabled={hosted.isPending} onPress={usePhotos} />
        {first ? <Button title={t("kyc.later")} variant="ghost" block onPress={openApp} /> : null}
      </Screen>
    );
  }

  const rejected = s.status === "rejected";
  const ended = endedText(s.ended_reason); // cancelled or ran out since the last real result
  const view = mode ?? (rejected && !isHosted && !ended ? "photos" : "choice");

  if (view === "choice") {
    return (
      <View style={styles.fill}>
        <Screen scroll edges={[]}>
          {rejected ? (
            <StatusHero tone="coral" icon={<RefreshCw color={colors.coralInk} size={24} />} badge={t("kyc.retryRequired")} meta={when("kyc.checkedAt", s.decided_at)}>
              <Text variant="body">{rejectText(s.reject_reason)}</Text>
              {ended ? <Text variant="body">{ended}</Text> : null}
              <GetHelp />
            </StatusHero>
          ) : ended ? (
            <StatusHero tone="amber" icon={<RefreshCw color={colors.amberInk} size={24} />} badge={t("kyc.endedBadge")}>
              <Text variant="body">{ended}</Text>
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
            <PhotoSlot
              selfie
              label={t("kyc.selfie")}
              hint={t("kyc.selfieHint")}
              uri={photos.selfie}
              onPick={setPhoto("selfie")}
            />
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
        <BottomBar>
          {!consent || !photos.selfie ? (
            <Text variant="caption" color="inkMuted">
              {t(consent ? "kyc.missSelfie" : "kyc.missConsent")}
            </Text>
          ) : null}
          <Button
            title={rejected ? t("kyc.tryAgain") : t("kyc.hostedStart")}
            variant={hostedError?.offerPhotos ? "secondary" : "accent"}
            block
            disabled={!consent || !photos.selfie}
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
        </BottomBar>
      </View>
    );
  }

  const missing = missingForSubmit(last4, photos, consent);

  return (
    <View style={styles.fill}>
      <Screen scroll edges={[]}>
        <Button title={t("kyc.useHosted")} variant="ghost" onPress={() => setMode("choice")} />
        {s.status === "rejected" ? (
          <StatusHero
            tone="coral"
            icon={<IdCard color={colors.coralInk} size={24} />}
            badge={t("kyc.notAccepted")}
            meta={when("kyc.checkedAt", s.decided_at)}
          >
            <Text variant="body">{rejectText(s.reject_reason)}</Text>
            <GetHelp />
          </StatusHero>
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

        <View style={styles.pair}>
          <View style={styles.flex}>
            <PhotoSlot compact label={t("kyc.front")} hint={t("kyc.frontHint")} uri={photos.front} onPick={setPhoto("front")} />
          </View>
          <View style={styles.flex}>
            <PhotoSlot
              compact
              selfie
              label={t("kyc.selfie")}
              hint={t("kyc.selfieHint")}
              uri={photos.selfie}
              onPick={setPhoto("selfie")}
            />
          </View>
        </View>
        <PhotoSlot
          label={t("kyc.back")}
          uri={photos.back}
          onPick={setPhoto("back")}
          icon={<IdCard color={colors.tealInk} size={18} />}
        />
        <PhotoSlot
          label={t("kyc.business")}
          hint={t("kyc.businessHint")}
          uri={photos.business}
          onPick={setPhoto("business")}
          icon={<FileText color={colors.tealInk} size={18} />}
        />

        <TextField
          label={t("kyc.last4")}
          value={last4}
          onChangeText={(v) => setLast4(v.replace(/[^0-9a-z]/gi, ""))}
          maxLength={4}
          autoCapitalize="characters"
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
      <BottomBar>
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
          iconAfter={<ArrowRight color={missing ? colors.inkMuted : colors.onPrimary} size={18} />}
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
      </BottomBar>
    </View>
  );
}

/** Refused and they don't agree, or it keeps failing: a person at Gigssy looks at it (A2). */
function GetHelp() {
  const router = useRouter();
  const { t } = useT();
  return <TextLink title={t("kyc.getHelp")} color="coralInk" onPress={() => router.push("/help/account?kind=id_check" as Href)} />;
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  optionHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  heroHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pair: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm + 4 },
  fill: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  bigIcon: { width: 48, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  privacy: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
});
