import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Share, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useConsents, useMe } from "../src/api/queries";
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
import { spacing } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";

/**
 * Profile → Privacy (F4.4, DPDP Act): consents, download my data, delete my account.
 * Deletion keeps a 7-day undo; after that the server erases the account.
 */
export default function PrivacyScreen() {
  const me = useMe();
  const consents = useConsents();

  if (me.isPending || consents.isPending) return <LoadingState label="Loading…" />;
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
      <ConsentsCard rows={consentRows(consents.data)} />
      <ExportCard />
      <DeleteCard pending={me.data.status === "deletion_pending"} />
    </Screen>
  );
}

function ConsentsCard({ rows }: { rows: ReturnType<typeof consentRows> }) {
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (purpose: string) => api.delete("/v1/me/consents/{purpose}", { path: { purpose } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.consents }),
    onError: (err) => Alert.alert("Couldn't withdraw", friendlyMessage(err)),
  });

  function confirmWithdraw(purpose: string, label: string, after?: string) {
    Alert.alert(`Withdraw "${label}"?`, after ?? "We'll stop using your data for this from now on.", [
      { text: "Keep", style: "cancel" },
      { text: "Withdraw", style: "destructive", onPress: () => withdraw.mutate(purpose) },
    ]);
  }

  return (
    <Card>
      <Text variant="heading">What you agreed to</Text>
      {rows.length === 0 ? (
        <Text variant="caption" color="inkMuted">
          No consents recorded yet.
        </Text>
      ) : null}
      {rows.map((r) => (
        <View key={r.purpose} style={styles.consent}>
          <View style={styles.row}>
            <Text variant="bodyStrong" style={styles.flex}>
              {r.label}
            </Text>
            <Badge label={r.active ? "Agreed" : "Withdrawn"} tone={r.active ? "teal" : "neutral"} />
          </View>
          {r.about ? (
            <Text variant="caption" color="inkMuted">
              {r.about}
            </Text>
          ) : null}
          <Text variant="caption" color="inkMuted">
            {r.active ? "Agreed" : "Withdrawn"} {formatUtcToIst(r.since)} · notice {r.version}
          </Text>
          {r.canWithdraw ? (
            <Button
              title="Withdraw"
              variant="ghost"
              loading={withdraw.isPending && withdraw.variables === r.purpose}
              onPress={() => confirmWithdraw(r.purpose, r.label, r.afterWithdraw)}
            />
          ) : r.active ? (
            <Text variant="caption" color="inkMuted">
              Needed to use Gigssy. To stop, delete your account below.
            </Text>
          ) : null}
        </View>
      ))}
    </Card>
  );
}

function ExportCard() {
  const [info, setInfo] = useState<string | null>(null);
  const download = useMutation({
    mutationFn: async () => exportSummary((await api.get("/v1/me/data-export")) as Record<string, unknown>),
    onSuccess: async (s) => {
      setInfo(`Ready: ${s.sections.length} sections, about ${s.kb} KB.`);
      // The system share sheet: save it to Files/Drive or send it to yourself.
      await Share.share({ title: "My Gigssy data", message: s.text });
    },
    onError: (err) => setInfo(friendlyMessage(err)),
  });

  return (
    <Card>
      <Text variant="heading">Download my data</Text>
      <Text variant="caption" color="inkMuted">
        Your profile, gigs, applications, messages you sent, payments and ratings, as text (JSON) you can save or send
        to yourself. It's personal: keep it private.
      </Text>
      {info ? (
        <Text variant="caption" color="inkMuted" role="status">
          {info}
        </Text>
      ) : null}
      <Button title="Download my data" variant="secondary" loading={download.isPending} onPress={() => download.mutate()} />
    </Card>
  );
}

function DeleteCard({ pending }: { pending: boolean }) {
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
      setMessage("Deletion cancelled. Your account is active again.");
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) => setMessage(deletionErrorMessage(err, friendlyMessage)),
  });

  if (pending || eraseAfter) {
    return (
      <Card>
        <Badge label="Deletion requested" tone="coral" />
        <Text variant="heading">Your account will be deleted</Text>
        <Text variant="body" color="inkMuted">
          {eraseAfter
            ? `It will be erased after ${formatUtcToIst(eraseAfter)}.`
            : `It will be erased ${UNDO_DAYS} days after you asked.`}{" "}
          Until then you can change your mind.
        </Text>
        {message ? (
          <Text variant="caption" color="coralInk" role="alert">
            {message}
          </Text>
        ) : null}
        <Button title="Undo: keep my account" variant="accent" block loading={undo.isPending} onPress={() => undo.mutate()} />
      </Card>
    );
  }

  return (
    <Card>
      <Text variant="heading">Delete my account</Text>
      <Text variant="caption" color="inkMuted">
        You have {UNDO_DAYS} days to undo. After that your open gigs are cancelled, your applications are withdrawn, and
        your profile, photos, messages and alerts are erased. Payment records, safety reports and star ratings stay,
        without your name. If a report about you is still open, the text of your messages is kept as evidence.
      </Text>
      {message ? (
        <Text variant="caption" color={message.startsWith("Deletion cancelled") ? "tealInk" : "coralInk"} role="alert">
          {message}
        </Text>
      ) : null}
      <TextField
        label={`Type ${DELETE_WORD} to confirm`}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Button
        title="Delete my account"
        variant="ghost"
        block
        disabled={!deleteConfirmed(typed)}
        loading={request.isPending}
        onPress={() => request.mutate()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  consent: { gap: 2, paddingVertical: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
