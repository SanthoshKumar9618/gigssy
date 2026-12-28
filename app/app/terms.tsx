import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openLink } from "../src/lib/links";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useMeta } from "../src/api/queries";
import { useSession } from "../src/auth/SessionContext";
import { formatDay } from "../src/lib/format";
import { categoryColors, colors, radii, shadows, spacing, touch } from "../src/theme/tokens";
import { ArrowRight, ChevronRight, CircleUser, FileText, Lock, ShieldCheck } from "../src/ui/icons";
import { Button, Checkbox, ErrorState, HeroGradient, LoadingState, Logo, OfflineBanner, Text, TextLink, TicketDivider } from "../src/ui";
import { useT } from "../src/i18n";

/**
 * Terms gate (Google Play user-generated content rule + DPDP notice). Shown once after sign-up,
 * and again whenever the server's legal version changes. The server records the acceptance
 * with that version, and refuses posting or applying without it (TERMS_REQUIRED).
 *
 * Design canvas "Before you start" (22 Dec 2026): three short promises on a ticket card, the
 * documents as small links in its stub, and the tick box + button pinned in thumb reach. The box
 * always starts empty: agreeing has to be the person's own act.
 */
export default function TermsScreen() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, signOut } = useSession();
  const meta = useMeta();
  const insets = useSafeAreaInsets();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = useMutation({
    mutationFn: (version: string) => api.post("/v1/me/legal", { body: { version } }),
    onSuccess: (me) => {
      queryClient.setQueryData(queryKeys.me, me);
      router.replace("/");
    },
    onError: (err) => {
      setError(friendlyMessage(err));
      void meta.refetch(); // TERMS_OUTDATED: load the new version
    },
  });

  if (status === "signedOut") return <Redirect href="/(auth)/login" />;
  if (meta.isPending) return <LoadingState label={t("common.loading")} />;
  const legal = meta.data?.legal;
  if (!legal) return <ErrorState message={t("terms.noLinks")} onRetry={() => void meta.refetch()} />;

  const updated = formatDay(legal.version);
  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* No header bar on this page, so it keeps clear of the status bar itself. */}
        <HeroGradient style={[styles.hero, { paddingTop: insets.top + spacing.sm }]}>
          <View style={styles.top}>
            <Logo size={34} tagline={false} />
            <TextLink title={t("profile.signOut")} color="inkMuted" onPress={() => void signOut()} />
          </View>
          <View style={styles.chip}>
            <Text variant="label" color="amberInk">
              {t("terms.quickStep")}
            </Text>
          </View>
          <Text variant="display" role="heading">
            {t("terms.title")}
          </Text>
          <Text variant="body" color="inkMuted">
            {t("terms.intro")}
          </Text>
        </HeroGradient>

        <View style={styles.ticket}>
          <View style={styles.promises}>
            <PromiseRow
              icon={<CircleUser color={colors.amberInk} size={22} />}
              bg={colors.amberSoft}
              title={t("terms.adultTitle")}
              body={t("terms.adultBody")}
            />
            <PromiseRow
              icon={<ShieldCheck color={colors.coralInk} size={22} />}
              bg={colors.coralSoft}
              title={t("terms.safeTitle")}
              body={t("terms.safeBody")}
            />
            <PromiseRow
              icon={<Lock color={LILAC.fg} size={22} />}
              bg={LILAC.bg}
              title={t("terms.dataTitle")}
              body={t("terms.dataBody")}
            />
          </View>
          <TicketDivider />
          <View style={styles.stub}>
            <View style={styles.docs}>
              <DocLink title={t("terms.termsShort")} label={t("terms.readTerms")} url={legal.terms_url} />
              <DocLink title={t("terms.privacyShort")} label={t("terms.readPrivacy")} url={legal.privacy_url} />
            </View>
            <Text variant="caption" color="inkMuted" style={styles.version}>
              {updated ? t("terms.updated", { date: updated }) : t("terms.version", { version: legal.version })}
            </Text>
          </View>
        </View>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        <OfflineBanner />
        {error ? (
          <Text variant="caption" color="coralInk" role="alert">
            {error}
          </Text>
        ) : null}
        <Checkbox label={t("terms.agree")} checked={agreed} onChange={setAgreed} tinted />
        <Button
          title={t("terms.continue")}
          variant="accent"
          block
          disabled={!agreed}
          loading={accept.isPending}
          loadingTitle={t("terms.saving")}
          iconAfter={<ArrowRight color={agreed ? colors.onPrimary : colors.inkMuted} size={18} />}
          onPress={() => {
            setError(null);
            accept.mutate(legal.version);
          }}
        />
      </View>
    </View>
  );
}

const LILAC = categoryColors.event_staff; // the soft lilac tile of the design

function PromiseRow({ icon, bg, title, body }: { icon: React.ReactNode; bg: string; title: string; body: string }) {
  return (
    <View style={styles.promise}>
      <View style={[styles.promiseIcon, { backgroundColor: bg }]}>{icon}</View>
      <View style={styles.promiseText}>
        <Text variant="heading">{title}</Text>
        <Text variant="caption" color="inkMuted">
          {body}
        </Text>
      </View>
    </View>
  );
}

/** Opens the document in the browser. Short on screen; a screen reader hears the full name. */
function DocLink({ title, label, url }: { title: string; label: string; url: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => openLink(url)}
      style={({ pressed }) => [styles.doc, pressed && styles.docPressed]}
    >
      <FileText color={colors.tealInk} size={18} />
      <Text variant="bodyStrong" style={styles.docTitle}>
        {title}
      </Text>
      <ChevronRight color={colors.inkMuted} size={16} />
    </Pressable>
  );
}

const OVERLAP = 44; // how far the ticket slides up over the peach panel

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  scroll: { paddingBottom: spacing.lg },
  hero: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: OVERLAP + spacing.lg,
    borderBottomLeftRadius: radii.xl,
    borderBottomRightRadius: radii.xl,
  },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.xs },
  chip: {
    alignSelf: "flex-start",
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
  },
  ticket: {
    marginTop: -OVERLAP,
    marginHorizontal: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  promises: { gap: spacing.md, padding: spacing.lg },
  promise: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  promiseIcon: { width: 44, height: 44, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
  promiseText: { flex: 1, gap: spacing.xxs },
  stub: { gap: spacing.sm, padding: spacing.md },
  docs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  doc: {
    flexGrow: 1,
    flexBasis: 130, // side by side, or one under the other at large text sizes
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.paper,
  },
  docPressed: { opacity: 0.7 },
  docTitle: { flex: 1 },
  version: { textAlign: "center" },
  bar: {
    gap: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
});
