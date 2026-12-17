import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Linking, Share, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useConsents, useMe, useMeta } from "../src/api/queries";
import { useSession } from "../src/auth/SessionContext";
import { failedToLoad } from "../src/api/queryState";
import { formatUtcToIst } from "../src/lib/format";
import {
  consentRows,
  DELETE_WORD,
  deleteConfirmed,
  deletionErrorMessage,
  exportSummary,
  UNDO_DAYS,
} from "../src/lib/privacy";
import { colors, radii, spacing } from "../src/theme/tokens";
import { Download, FileText, LogOut, Trash2 } from "../src/ui/icons";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextField, TextLink } from "../src/ui";
import { useT } from "../src/i18n";

/**
 * Profile → Privacy (F4.4, DPDP Act): consents, download my data, delete my account.
 * Deletion keeps a 7-day undo; after that the server erases the account.
 */
export default function PrivacyScreen() {
  const { t } = useT();
  const me = useMe();
  const consents = useConsents();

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
      <DeleteCard pending={me.data.status === "deletion_pending"} />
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
      <TextLink title={t("terms.readTerms")} onPress={() => void Linking.openURL(legal.terms_url)} />
      <TextLink title={t("terms.readPrivacy")} onPress={() => void Linking.openURL(legal.privacy_url)} />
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
    <Card>
      <CardHead icon={<FileText color={colors.tealInk} size={18} />} title={t("privacy.agreedTitle")} />
      {rows.length === 0 ? (
        <Text variant="caption" color="inkMuted">
          {t("privacy.noConsents")}
        </Text>
      ) : null}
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
    </Card>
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
      <Button title={t("privacy.download")} variant="secondary" block loading={download.isPending} onPress={() => download.mutate()} />
    </Card>
  );
}

function DeleteCard({ pending }: { pending: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [eraseAfter, setEraseAfter] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: () => api.post("/v1/me/deletion-request") as Promise<{ erase_after: string }>,
    onSuccess: (res) => {
      setEraseAfter(res.erase_after);
      setTyped("");
      setMessage(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) => setMessage(friendlyMessage(err)),
  });
  const undo = useMutation({
    mutationFn: () => api.post("/v1/me/deletion-request/cancel"),
    onSuccess: () => {
      setEraseAfter(null);
      setMessage(t("privacy.cancelled"));
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) => setMessage(deletionErrorMessage(err, friendlyMessage)),
  });

  if (pending || eraseAfter) {
    return (
      <Card>
        <Badge label={t("privacy.requested")} tone="coral" />
        <Text variant="heading">{t("privacy.willDelete")}</Text>
        <Text variant="body" color="inkMuted">
          {eraseAfter
            ? t("privacy.erasedAfter", { when: formatUtcToIst(eraseAfter) })
            : t("privacy.erasedDays", { days: UNDO_DAYS })}
        </Text>
        {message ? (
          <Text variant="caption" color="coralInk" role="alert">
            {message}
          </Text>
        ) : null}
        <Button title={t("privacy.undo")} variant="accent" block loading={undo.isPending} onPress={() => undo.mutate()} />
      </Card>
    );
  }

  return (
    <Card>
      <CardHead icon={<Trash2 color={colors.coralInk} size={18} />} title={t("privacy.delete")} danger />
      <Text variant="caption" color="inkMuted">
        {t("privacy.deleteBody", { days: UNDO_DAYS })}
      </Text>
      {message ? (
        <Text variant="caption" color={message === t("privacy.cancelled") ? "tealInk" : "coralInk"} role="alert">
          {message}
        </Text>
      ) : null}
      <TextField
        label={t("privacy.typeToConfirm", { word: DELETE_WORD })}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Button
        title={t("privacy.delete")}
        variant="danger"
        block
        disabled={!deleteConfirmed(typed)}
        loading={request.isPending}
        onPress={() => request.mutate()}
      />
    </Card>
  );
}

/** U6: an icon tile + heading for each privacy card (coral for the irreversible one). */
function CardHead({ icon, title, danger = false }: { icon: React.ReactNode; title: string; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <View style={[styles.icon, { backgroundColor: danger ? colors.coralSoft : colors.tealSoft }]}>{icon}</View>
      <Text variant="heading" style={styles.flex}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 36, height: 36, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  consent: { gap: 2, paddingVertical: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
