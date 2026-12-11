import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Linking, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useMeta } from "../src/api/queries";
import { useSession } from "../src/auth/SessionContext";
import { colors, spacing } from "../src/theme/tokens";
import { FileText, ShieldCheck } from "../src/ui/icons";
import { Button, Card, Checkbox, ErrorState, LoadingState, Screen, Text, TextLink } from "../src/ui";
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
    <Screen scroll>
      <View style={styles.head}>
        <ShieldCheck color={colors.tealInk} size={28} />
        <Text variant="title">{t("terms.title")}</Text>
      </View>
      <Card>
        <Text variant="body">{t("terms.body")}</Text>
        <TextLink title={t("terms.readTerms")} onPress={() => void Linking.openURL(legal.terms_url)} />
        <TextLink title={t("terms.readPrivacy")} onPress={() => void Linking.openURL(legal.privacy_url)} />
        <View style={styles.version}>
          <FileText color={colors.inkMuted} size={14} />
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

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  version: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
});
