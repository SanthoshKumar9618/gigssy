import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pressable, StyleSheet, View } from "react-native";
import { openLink } from "../src/lib/links";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useMeta } from "../src/api/queries";
import { useSession } from "../src/auth/SessionContext";
import { formatDay } from "../src/lib/format";
import { categoryColors, colors, fonts, radii, spacing, touch } from "../src/theme/tokens";
import { ArrowRight, ChevronRight, FileText, Lock, ShieldCheck } from "../src/ui/icons";
import { AuthPage } from "../src/components/AuthPage";
import { Button, Checkbox, ErrorState, LoadingState, Logo, Text, TextLink } from "../src/ui";
import { useT } from "../src/i18n";

/**
 * Terms gate (Google Play user-generated content rule + DPDP notice). Shown once after sign-up,
 * and again whenever the server's legal version changes. The server records the acceptance
 * with that version, and refuses posting or applying without it (TERMS_REQUIRED).
 *
 * Same layout as the sign-in pages (1 Jan 2027): three short promises, the two documents, and the
 * tick box + button pinned in thumb reach. The box always starts empty: agreeing has to be the
 * person's own act.
 */
export default function TermsScreen() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, signOut } = useSession();
  const meta = useMeta();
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
    <AuthPage
      logo={<Logo size={40} tagline={false} />}
      right={<TextLink title={t("profile.signOut")} color="inkMuted" onPress={() => void signOut()} />}
      title={t("terms.title")}
      footer={
        <>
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
        </>
      }
    >
      <View>
        <PromiseRow
          icon={
            <Text variant="bodyStrong" color="amberInk" style={styles.age} maxFontSizeMultiplier={1.2}>
              18+
            </Text>
          }
          bg={colors.amberSoft}
          title={t("terms.adultTitle")}
          body={t("terms.adultBody")}
        />
        <View style={styles.line} />
        <PromiseRow
          icon={<ShieldCheck color={colors.tealInk} size={24} />}
          bg={colors.tealSoft}
          title={t("terms.safeTitle")}
          body={t("terms.safeBody")}
        />
        <View style={styles.line} />
        <PromiseRow
          icon={<Lock color={LILAC.fg} size={24} />}
          bg={LILAC.bg}
          title={t("terms.dataTitle")}
          body={t("terms.dataBody")}
        />
      </View>
      <View style={styles.docs}>
        <DocLink title={t("terms.termsShort")} label={t("terms.readTerms")} url={legal.terms_url} />
        <DocLink title={t("terms.privacyShort")} label={t("terms.readPrivacy")} url={legal.privacy_url} />
      </View>
      <Text variant="caption" color="inkMuted" style={styles.version}>
        {updated ? t("terms.updated", { date: updated }) : t("terms.version", { version: legal.version })}
      </Text>
    </AuthPage>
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

const TILE = 52;

const styles = StyleSheet.create({
  promise: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  promiseIcon: { width: TILE, height: TILE, borderRadius: radii.button, alignItems: "center", justifyContent: "center" },
  promiseText: { flex: 1, gap: spacing.xxs },
  age: { fontFamily: fonts.sansBold, fontSize: 17 },
  line: { height: 1, marginLeft: TILE + spacing.md, backgroundColor: colors.border },
  docs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  doc: {
    flexGrow: 1,
    flexBasis: 130, // side by side, or one under the other at large text sizes
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight + 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.button,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  docPressed: { opacity: 0.7 },
  docTitle: { flex: 1 },
  version: { textAlign: "center" },
});
