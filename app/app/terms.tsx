import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useMeta } from "../src/api/queries";
import { useSession } from "../src/auth/SessionContext";
import { colors, radii, spacing, touch } from "../src/theme/tokens";
import { ChevronRight, FileText } from "../src/ui/icons";
import { Button, Card, Checkbox, ErrorState, LoadingState, Logo, Screen, Text } from "../src/ui";
import { useT } from "../src/i18n";

/**
 * Terms gate (Google Play user-generated content rule + DPDP notice). Shown once after sign-up,
 * and again whenever the server's legal version changes. The server records the acceptance
 * with that version, and refuses posting or applying without it (TERMS_REQUIRED).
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

  return (
    // No header bar on this page, so it keeps clear of the status bar itself.
    <Screen scroll edges={["top", "bottom"]}>
      <Logo size={44} />
      <Text variant="display" style={styles.title}>
        {t("terms.title")}
      </Text>
      <Card>
        <Text variant="body">{t("terms.body")}</Text>
        <DocLink title={t("terms.readTerms")} url={legal.terms_url} />
        <DocLink title={t("terms.readPrivacy")} url={legal.privacy_url} />
        <View style={styles.version}>
          <Text variant="caption" color="inkMuted">
            {t("terms.version", { version: legal.version })}
          </Text>
        </View>
      </Card>
      <Checkbox label={t("terms.agree")} checked={agreed} onChange={setAgreed} />
      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
      <Button
        title={t("terms.continue")}
        variant="accent"
        block
        disabled={!agreed}
        loading={accept.isPending}
        onPress={() => {
          setError(null);
          accept.mutate(legal.version);
        }}
      />
      <Button title={t("profile.signOut")} variant="ghost" block onPress={() => void signOut()} />
    </Screen>
  );
}

/** A full-width row that opens the document in the browser. */
function DocLink({ title, url }: { title: string; url: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => void Linking.openURL(url)}
      style={({ pressed }) => [styles.doc, pressed && styles.docPressed]}
    >
      <FileText color={colors.tealInk} size={20} />
      <Text variant="bodyStrong" color="tealInk" style={styles.docTitle}>
        {title}
      </Text>
      <ChevronRight color={colors.tealInk} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: spacing.sm },
  doc: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight + 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
  docPressed: { opacity: 0.7 },
  docTitle: { flex: 1 },
  version: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
});
