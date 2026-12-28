import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, type Href } from "expo-router";
import { Alert, Share, StyleSheet, View } from "react-native";
import { openLink } from "../src/lib/links";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useConsents, useMe, useMeta } from "../src/api/queries";
import { DeletionPending, useDeletion } from "../src/components/DeletionPending";
import { MenuCard } from "../src/components/MenuRow";
import { useSession } from "../src/auth/SessionContext";
import { failedToLoad } from "../src/api/queryState";
import { formatUtcToIst } from "../src/lib/format";
import {
  consentRows,
  exportSummary,
  UNDO_DAYS,
} from "../src/lib/privacy";
import { colors, spacing } from "../src/theme/tokens";
import { Download, FileText, LogOut, Trash2 } from "../src/ui/icons";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextLink } from "../src/ui";
import { useT } from "../src/i18n";

/**
 * Profile → Privacy (F4.4, DPDP Act): consents, download my data, delete my account.
 * Deletion keeps a 7-day undo; after that the server erases the account.
 */
export default function PrivacyScreen() {
  const { t } = useT();
  const me = useMe();
  const consents = useConsents();
  const deletion = useDeletion();

  if (me.isPending || consents.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(me) || failedToLoad(consents)) {
    return (
      <ErrorState
        message={friendlyMessage(me.error ?? consents.error)}
        onRetry={() => {
          void me.refetch();
          void consents.refetch();
        }}
      />
    );
  }

  return (
    <Screen scroll>
      {/* U6: what you can take, then what you agreed to, then leaving: the design's order. */}
      <ExportCard />
      <ConsentsCard rows={consentRows(consents.data)} />
      <LegalCard />
      <SignOutEverywhereCard />
      {me.data.status === "deletion_pending" ? <DeletionPending deletion={deletion} /> : <DeleteCard message={deletion.message} />}
    </Screen>
  );
}

/** Play: the privacy policy must be reachable inside the app, not only on the store page. */
function LegalCard() {
  const { t } = useT();
  const legal = useMeta().data?.legal;
  if (!legal) return null;
  return (
    <Card>
      <CardHead icon={<FileText color={colors.tealInk} size={18} />} title={t("privacy.legalTitle")} />
      <TextLink title={t("terms.readTerms")} onPress={() => openLink(legal.terms_url)} />
      <TextLink title={t("terms.readPrivacy")} onPress={() => openLink(legal.privacy_url)} />
    </Card>
  );
}

function SignOutEverywhereCard() {
  const { t } = useT();
  const { signOutEverywhere } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHead icon={<LogOut color={colors.tealInk} size={18} />} title={t("privacy.signOutAll")} />
      <Text variant="caption" color="inkMuted">
        {t("privacy.signOutAllBody")}
      </Text>
      <Button
        title={t("privacy.signOutAll")}
        variant="ghost"
        block
        loading={busy}
        onPress={() => {
          setBusy(true);
          signOutEverywhere().catch((err: unknown) => {
            setBusy(false);
            Alert.alert(t("privacy.signOutAllFailed"), friendlyMessage(err));
          });
        }}
      />
    </Card>
  );
}

function ConsentsCard({ rows }: { rows: ReturnType<typeof consentRows> }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (purpose: string) => api.delete("/v1/me/consents/{purpose}", { path: { purpose } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.consents }),
    onError: (err) => Alert.alert(t("apps.withdrawFailed"), friendlyMessage(err)),
  });

  function confirmWithdraw(purpose: string, label: string, after?: string) {
    Alert.alert(t("privacy.withdrawTitle", { label }), after ?? t("privacy.withdrawBody"), [
      { text: t("job.keep"), style: "cancel" },
      { text: t("apps.withdraw"), style: "destructive", onPress: () => withdraw.mutate(purpose) },
    ]);
  }

  return (
    <>
      <Text variant="label" color="inkMuted">
        {t("privacy.agreedTitle")}
      </Text>
      {rows.length === 0 ? (
        <Text variant="caption" color="inkMuted">
          {t("privacy.noConsents")}
        </Text>
      ) : null}
      {rows.length > 0 ? (
        <MenuCard>
          {rows.map((r) => (
            <View key={r.purpose} style={styles.consent}>
              <View style={styles.row}>
                <Text variant="bodyStrong" style={styles.flex}>
                  {r.label}
                </Text>
                <Badge label={r.active ? t("privacy.agreed") : t("privacy.withdrawn")} tone={r.active ? "teal" : "neutral"} />
              </View>
              {r.about ? (
                <Text variant="caption" color="inkMuted">
                  {r.about}
                </Text>
              ) : null}
              <Text variant="caption" color="inkMuted">
                {t(r.active ? "privacy.agreedLine" : "privacy.withdrawnLine", { when: formatUtcToIst(r.since), version: r.version })}
              </Text>
              {r.canWithdraw ? (
                <Button
                  title={t("apps.withdraw")}
                  variant="ghost"
                  loading={withdraw.isPending && withdraw.variables === r.purpose}
                  onPress={() => confirmWithdraw(r.purpose, r.label, r.afterWithdraw)}
                />
              ) : r.active ? (
                <Text variant="caption" color="inkMuted">
                  {t("privacy.required")}
                </Text>
              ) : null}
            </View>
          ))}
        </MenuCard>
      ) : null}
    </>
  );
}

function ExportCard() {
  const { t } = useT();
  const [info, setInfo] = useState<string | null>(null);
  const download = useMutation({
    mutationFn: async () => exportSummary((await api.get("/v1/me/data-export")) as Record<string, unknown>),
    onSuccess: async (s) => {
      setInfo(t("privacy.ready", { sections: s.sections.length, kb: s.kb }));
      // The system share sheet: save it to Files/Drive or send it to yourself.
      await Share.share({ title: t("privacy.shareTitle"), message: s.text });
    },
    onError: (err) => setInfo(friendlyMessage(err)),
  });

  return (
    <Card>
      <CardHead icon={<Download color={colors.tealInk} size={18} />} title={t("privacy.download")} />
      <Text variant="caption" color="inkMuted">
        {t("privacy.downloadBody")}
      </Text>
      {info ? (
        <Text variant="caption" color="inkMuted" role="status">
          {info}
        </Text>
      ) : null}
      <Button title={t("privacy.prepare")} variant="secondary" block loading={download.isPending} onPress={() => download.mutate()} />
    </Card>
  );
}

/** The way out: a page of its own asks for the confirmation. */
function DeleteCard({ message }: { message: string | null }) {
  const { t } = useT();
  const router = useRouter();
  return (
    <Card style={styles.leave}>
      <View style={styles.row}>
        <Trash2 color={colors.coralInk} size={18} />
        <Text variant="bodyStrong" color="coralInk" style={styles.flex}>
          {t("privacy.delete")}
        </Text>
      </View>
      <Text variant="caption">{t("privacy.deleteShort", { days: UNDO_DAYS })}</Text>
      {message ? (
        <Text variant="caption" color="tealInk" role="alert">
          {message}
        </Text>
      ) : null}
      <Button title={t("privacy.delete")} variant="danger" block onPress={() => router.push("/delete-account" as Href)} />
    </Card>
  );
}

/** An icon tile + heading for a card. */
function CardHead({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <View style={styles.row}>
      <View style={styles.icon}>{icon}</View>
      <Text variant="bodyStrong" style={styles.flex}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tealSoft,
  },
  consent: { gap: 2, padding: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2 },
  flex: { flex: 1 },
  leave: { backgroundColor: colors.coralSoft },
});
