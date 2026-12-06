import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { DETAILS_MAX, refreshAfterBlock, REPORT_REASONS, type ReportReason, reportProblem } from "../../src/lib/safety";
import { spacing } from "../../src/theme/tokens";
import { Button, Card, Checkbox, Chip, Screen, Text, TextField } from "../../src/ui";

/**
 * Report or block one person (F4.2), opened from a gig, an applicant card or a chat.
 * The reporter is never told the outcome; a block works both ways and takes effect at once.
 */
export default function ReportScreen() {
  const { userId, name, jobId } = useLocalSearchParams<{ userId: string; name?: string; jobId?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const who = name || "this person";
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<null | "reported" | "blocked" | "both">(null);
  // One key per screen visit: a retry after a network error sends the same report.
  const [reportKey] = useState(makeIdempotencyKey);

  const block = useMutation({
    mutationFn: () => api.post("/v1/blocks", { body: { blocked_user_id: userId! } }),
    onSuccess: () => refreshAfterBlock(queryClient),
  });

  const report = useMutation({
    mutationFn: async () => {
      await api.post("/v1/reports", {
        body: { reported_user_id: userId!, job_id: jobId || null, reason: reason!, details: details.trim() || null },
        idempotencyKey: reportKey,
      });
      if (alsoBlock) await block.mutateAsync();
    },
    onSuccess: () => setDone(alsoBlock ? "both" : "reported"),
    onError: (err) => setProblem(friendlyMessage(err)),
  });

  function sendReport() {
    const p = reportProblem(reason, details);
    setProblem(p);
    if (!p) report.mutate();
  }

  function confirmBlock() {
    Alert.alert(
      `Block ${who}?`,
      "You won't see each other's gigs, applications or chats, and neither of you can apply or message. You can unblock later in Profile.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: () =>
            block.mutate(undefined, {
              onSuccess: () => setDone("blocked"),
              onError: (err) => setProblem(friendlyMessage(err)),
            }),
        },
      ],
    );
  }

  if (done) {
    return (
      <Screen>
        <Card>
          <Text variant="heading">
            {done === "blocked" ? `${who} is blocked` : done === "both" ? "Reported and blocked" : "Thanks for reporting"}
          </Text>
          <Text variant="body" color="inkMuted">
            {done === "reported"
              ? "Our safety team reviews every report. We don't share the outcome, to protect everyone involved."
              : "You won't see each other on Gigssy any more. You can unblock in Profile → Blocked people."}
          </Text>
          {done !== "blocked" ? (
            <Text variant="caption" color="inkMuted">
              In danger right now? Call 112.
            </Text>
          ) : null}
        </Card>
        <Button title="Done" variant="accent" block onPress={() => router.replace("/(tabs)/feed")} />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">Report {who}</Text>
      <Text variant="caption" color="inkMuted">
        They won't know who reported them. In danger right now? Call 112.
      </Text>
      <Text variant="label" color="inkMuted">
        What happened?
      </Text>
      <View style={styles.chips}>
        {REPORT_REASONS.map((r) => (
          <Chip key={r.value} label={r.label} selected={reason === r.value} onPress={() => setReason(r.value)} />
        ))}
      </View>
      <TextField
        label={reason === "other" ? "Details" : "Details (optional)"}
        value={details}
        onChangeText={setDetails}
        maxLength={DETAILS_MAX}
        multiline
        placeholder="What happened, and when?"
      />
      <Checkbox label={`Also block ${who}`} checked={alsoBlock} onChange={setAlsoBlock} />
      {problem ? (
        <Text variant="caption" color="coralInk" role="alert">
          {problem}
        </Text>
      ) : null}
      <Button title="Send report" variant="accent" block loading={report.isPending} onPress={sendReport} />
      <Card>
        <Text variant="bodyStrong">Just want to stop seeing them?</Text>
        <Text variant="caption" color="inkMuted">
          Blocking is private: they aren't told.
        </Text>
        <Button title={`Block ${who}`} variant="ghost" loading={block.isPending && !report.isPending} onPress={confirmBlock} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
