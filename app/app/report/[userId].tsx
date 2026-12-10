import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { DETAILS_MAX, refreshAfterBlock, REPORT_REASONS, type ReportReason, reportProblem } from "../../src/lib/safety";
import { spacing } from "../../src/theme/tokens";
import { Button, Card, Checkbox, Chip, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

/**
 * Report or block one person (F4.2), opened from a gig, an applicant card or a chat.
 * The reporter is never told the outcome; a block works both ways and takes effect at once.
 */
export default function ReportScreen() {
  const { userId, name, jobId } = useLocalSearchParams<{ userId: string; name?: string; jobId?: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const who = name || t("report.thisPerson");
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
      t("report.blockTitle", { who }),
      t("report.blockBody"),
      [
        { text: t("blocked.cancel"), style: "cancel" },
        {
          text: t("report.block"),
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
            {done === "blocked" ? t("report.isBlocked", { who }) : done === "both" ? t("report.both") : t("report.thanks")}
          </Text>
          <Text variant="body" color="inkMuted">
            {done === "reported"
              ? t("report.reviewed")
              : t("report.blockedBody")}
          </Text>
          {done !== "blocked" ? (
            <Text variant="caption" color="inkMuted">
              {t("report.danger")}
            </Text>
          ) : null}
        </Card>
        <Button title={t("report.done")} variant="accent" block onPress={() => router.replace("/(tabs)/feed")} />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">{t("report.title", { who })}</Text>
      <Text variant="caption" color="inkMuted">
        {t("report.anonymous")}
      </Text>
      <Text variant="label" color="inkMuted">
        {t("report.what")}
      </Text>
      <View style={styles.chips}>
        {REPORT_REASONS.map((r) => (
          <Chip key={r} label={t(`report.${r}`)} selected={reason === r} onPress={() => setReason(r)} />
        ))}
      </View>
      <TextField
        label={reason === "other" ? t("report.details") : t("report.detailsOptional")}
        value={details}
        onChangeText={setDetails}
        maxLength={DETAILS_MAX}
        multiline
        placeholder={t("report.detailsPlaceholder")}
      />
      <Checkbox label={t("report.alsoBlock", { who })} checked={alsoBlock} onChange={setAlsoBlock} />
      {problem ? (
        <Text variant="caption" color="coralInk" role="alert">
          {problem}
        </Text>
      ) : null}
      <Button title={t("report.send")} variant="accent" block loading={report.isPending} onPress={sendReport} />
      <Card>
        <Text variant="bodyStrong">{t("report.justBlock")}</Text>
        <Text variant="caption" color="inkMuted">
          {t("report.private")}
        </Text>
        <Button title={t("report.blockWho", { who })} variant="ghost" loading={block.isPending && !report.isPending} onPress={confirmBlock} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
