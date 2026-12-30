import React, { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { AppHeader } from "../../src/components/AppHeader";
import { categoryStyle } from "../../src/components/CategoryIcon";
import { RoundButton } from "../../src/components/RoundButton";
import { LocationBlock } from "../../src/components/LocationBlock";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { formatStart } from "../../src/lib/format";
import { alreadyUnlocked } from "../../src/lib/unlock";
import { colors, heroGradient, radii, shadows, spacing } from "../../src/theme/tokens";
import { ArrowRight, Camera, Check, MapPin, MessageCircle, Phone, ShieldCheck } from "../../src/ui/icons";
import {
  Badge,
  BottomBar,
  Button,
  Card,
  ErrorState,
  HeroGradient,
  LoadingState,
  OfflineBanner,
  Screen,
  Text,
} from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

const TEAL = { bg: colors.tealSoft, fg: colors.tealInk };
const LILAC = categoryStyle("event_staff");
const BLUE = categoryStyle("tuition");

/** U3: what opening the contact gives, with its icon. */
const WHAT_YOU_GET: { key: StringKey; Icon: typeof MapPin; look: { bg: string; fg: string } }[] = [
  { key: "unlock.address", Icon: MapPin, look: TEAL },
  { key: "unlock.chat", Icon: MessageCircle, look: LILAC },
  { key: "unlock.photo", Icon: Camera, look: BLUE },
];
/** M6a: this worker already sees the address and can already chat, so those aren't listed. */
const WHAT_YOU_GET_OPEN: typeof WHAT_YOU_GET = [
  { key: "unlock.phone", Icon: Phone, look: LILAC },
  { key: "unlock.photo", Icon: Camera, look: BLUE },
];

export default function UnlockScreen() {
  const { applicationId, jobId } = useLocalSearchParams<{ applicationId: string; jobId?: string }>();
  const router = useRouter();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const openKey = useRef(makeIdempotencyKey()); // one per visit: a retried tap opens it once
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function markOpen() {
    setOpened(true);
    void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    if (jobId) void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
  }

  /** Free for whoever the client accepted, also when their plan has ended since they applied. */
  async function open() {
    setMessage(null);
    setOpening(true);
    try {
      await api.post("/v1/unlocks", {
        body: { application_id: applicationId! },
        idempotencyKey: openKey.current,
      });
      markOpen();
    } catch (err) {
      if (isApiError(err, "ALREADY_UNLOCKED")) markOpen();
      else setMessage(friendlyMessage(err));
    } finally {
      setOpening(false);
    }
  }

  async function openChat() {
    try {
      const res = await api.get("/v1/applications/{application_id}/conversation", {
        path: { application_id: applicationId! },
      });
      router.push(`/chat/${res.conversation_id}`);
    } catch (err) {
      Alert.alert(t("job.chat"), friendlyMessage(err));
    }
  }

  // Opened from a notification with nothing underneath: the gig itself is the way out.
  const goBack = () =>
    router.canGoBack() ? router.back() : router.replace(jobId ? `/jobs/${jobId}` : "/(tabs)/applications");
  const header = <AppHeader title={t("hdr.unlock")} onBack={goBack} />;

  if (jobId && job.isPending) {
    return (
      <View style={styles.page}>
        {header}
        <LoadingState label={t("unlock.loading")} />
      </View>
    );
  }

  // No button for a gig we couldn't load: its contact may be open already, or the gig gone.
  if (jobId && !opened && failedToLoad(job)) {
    return (
      <View style={styles.page}>
        {header}
        <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />
      </View>
    );
  }

  const j = job.data;
  if (opened || alreadyUnlocked(j)) {
    return (
      <View style={styles.page}>
        {header}
        <Screen scroll>
          <Card>
            <Badge label={t("track.unlocked")} tone="teal" />
            <View style={styles.contact}>
              <PosterAvatar userId={j?.client_id ?? null} name={j?.client_name ?? t("chats.client")} size={48} />
              <View style={styles.flex}>
                <Text variant="heading">{j?.client_name ?? t("unlock.yourClient")}</Text>
                <View style={styles.badges}>
                  {j?.client_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
                  {j?.client_rating != null ? <Badge label={`★ ${j.client_rating.toFixed(1)}`} /> : null}
                </View>
              </View>
            </View>
            {j ? (
              <Text variant="caption" color="inkMuted">
                {j.title}
              </Text>
            ) : null}
          </Card>
          {j && (j.address_revealed || j.address_hidden_because === "suspended") ? (
            <LocationBlock
              unlocked
              areaLabel={j.area_label}
              exactAddress={j.address ?? undefined}
              hiddenBecause={j.address_hidden_because}
              lat={j.lat ?? undefined}
              lng={j.lng ?? undefined}
              hasPano={j.has_pano}
              onOpenPano={() => router.push(`/pano/${j.job_id}`)}
            />
          ) : j ? (
            <Card>
              <Text variant="caption" color="inkMuted">
                {t("unlock.addressLoading")}
              </Text>
            </Card>
          ) : null}
          <Button
            title={t("unlock.chat")}
            variant="accent"
            block
            icon={<MessageCircle color={colors.onPrimary} size={18} />}
            onPress={() => void openChat()}
          />
          {jobId ? <Button title={t("unlock.openGig")} variant="secondary" block onPress={() => router.replace(`/jobs/${jobId}`)} /> : null}
        </Screen>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
        <RoundButton kind="close" onPress={goBack} />
      </View>
      <OfflineBanner />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody}>
        {/* U3: lead with the good news (you were accepted), then what opening the contact gives. */}
        <HeroGradient straight style={styles.hero}>
          <View style={styles.heroIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Check color={colors.onPrimary} size={32} strokeWidth={2.6} />
          </View>
          <Text variant="title" accessibilityRole="header" style={styles.heroTitle}>
            {j?.client_name ? t("unlock.acceptedBy", { name: j.client_name }) : t("unlock.acceptedYou")}
          </Text>
          <Text variant="body" color="inkMuted">
            {j ? `${j.starts_at ? `${j.title} · ${formatStart(j.starts_at)}` : j.title}. ` : ""}
            {t(j?.address ? "unlock.leadOpen" : "unlock.lead")}
          </Text>
        </HeroGradient>

        <View style={styles.sheet}>
          <Text variant="label" color="inkMuted">
            {t("unlock.whatYouGet")}
          </Text>
          <Card style={styles.list}>
            {(j?.address ? WHAT_YOU_GET_OPEN : WHAT_YOU_GET).map(({ key, Icon, look }, i) => (
              <View key={key} style={[styles.getRow, i > 0 && styles.line]}>
                <View style={[styles.getIcon, { backgroundColor: look.bg }]}>
                  <Icon color={look.fg} size={19} />
                </View>
                <Text variant="body" style={styles.flex}>
                  {t(key)}
                </Text>
              </View>
            ))}
          </Card>
        </View>
      </ScrollView>

      <BottomBar>
        {message ? (
          <Text variant="caption" color="coralInk" role="alert" accessibilityLiveRegion="polite">
            {message}
          </Text>
        ) : null}
        <View style={styles.free}>
          <ShieldCheck color={colors.tealInk} size={18} />
          <Text variant="caption" color="tealInk" style={styles.flex}>
            {t("unlock.openFree")}
          </Text>
        </View>
        <Button
          title={t("apps.unlockContact")}
          block
          loading={opening}
          iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
          onPress={() => void open()}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  contact: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.sm },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  // The hero's first colour, so the bar and the panel under it are one surface.
  top: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm, backgroundColor: heroGradient[0].color },
  scroll: { flex: 1 },
  scrollBody: { flexGrow: 1 },
  // Takes the room that is left, so the list sits right above the price on a tall phone.
  hero: { flexGrow: 1, gap: spacing.sm + 4, paddingHorizontal: 20, paddingTop: spacing.sm, paddingBottom: spacing.lg + radii.xl },
  heroIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.accent,
  },
  heroTitle: { fontSize: 30, lineHeight: 36 },
  sheet: {
    gap: spacing.sm + 4,
    marginTop: -radii.xl, // over the panel, which also shows behind the round corners
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: spacing.lg,
    backgroundColor: colors.paper,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
  },
  list: { padding: 0, gap: 0 },
  getRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, paddingHorizontal: 14, paddingVertical: 12 },
  line: { borderTopWidth: 1, borderTopColor: colors.border },
  getIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  free: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
