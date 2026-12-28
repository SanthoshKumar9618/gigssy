import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { openLink } from "../../src/lib/links";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { DETAILS_MAX, refreshAfterBlock, REPORT_REASONS, type ReportReason, reportProblem } from "../../src/lib/safety";
import { colors, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { Ban, CalendarX, EllipsisVertical, IndianRupee, Phone, SendHorizontal, ShieldAlert, TriangleAlert, UserX } from "../../src/ui/icons";
import { BottomBar, Button, Card, Checkbox, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

const REASON_ICONS: Record<ReportReason, typeof Ban> = {
  harassment: TriangleAlert,
  unsafe: ShieldAlert,
  fraud: Ban,
  fee_bypass: IndianRupee,
  fake_profile: UserX,
  no_show: CalendarX,
  other: EllipsisVertical,
};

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
  const navigation = useNavigation();
  useEffect(() => navigation.setOptions({ title: t("report.title", { who }) }), [navigation, t, who]);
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
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        {/* U6: emergency first, as a real call button, before any form. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("report.call112")}
          onPress={() => openLink("tel:112")}
          style={({ pressed }) => [styles.danger, pressed && styles.dangerPressed]}
        >
          <Phone color={colors.onPrimary} size={18} />
          <Text variant="bodyStrong" color="onPrimary" style={styles.flex}>
            {t("report.danger")}
          </Text>
        </Pressable>
        <Text variant="body" color="inkMuted">
          {t("report.anonymousOnly")}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t("report.what")} style={styles.reasons}>
          {REPORT_REASONS.map((r) => {
            const on = reason === r;
            const Icon = REASON_ICONS[r];
            return (
              <Pressable
                key={r}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => setReason(r)}
                style={[styles.reason, on && styles.reasonOn]}
              >
                <View style={[styles.reasonIcon, on && styles.reasonIconOn]}>
                  <Icon color={on ? colors.coralInk : colors.inkMuted} size={16} />
                </View>
                <Text variant={on ? "bodyStrong" : "body"} style={styles.flex}>
                  {t(`report.${r}`)}
                </Text>
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
              </Pressable>
            );
          })}
        </View>
        <TextField
          label={reason === "other" ? t("report.details") : t("report.detailsOptional")}
          value={details}
          onChangeText={setDetails}
          maxLength={DETAILS_MAX}
          multiline
          placeholder={t("report.detailsPlaceholder")}
        />
        <View style={styles.also}>
          <Checkbox label={t("report.alsoBlock", { who })} checked={alsoBlock} onChange={setAlsoBlock} />
        </View>
        <Card>
          <Text variant="bodyStrong">{t("report.justBlock")}</Text>
          <Text variant="caption" color="inkMuted">
            {t("report.private")}
          </Text>
          <Button title={t("report.blockWho", { who })} variant="danger" block loading={block.isPending && !report.isPending} onPress={confirmBlock} />
        </Card>
      </Screen>
      <BottomBar>
        {problem ? (
          <Text variant="caption" color="coralInk" role="alert">
            {problem}
          </Text>
        ) : null}
        <Button
          title={t("report.send")}
          variant="accent"
          block
          loading={report.isPending}
          iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
          onPress={sendReport}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  danger: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    minHeight: touch.minHeight,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm,
    borderRadius: 16,
    backgroundColor: colors.coralInk,
  },
  dangerPressed: { opacity: 0.8 },
  reasons: { gap: spacing.sm },
  reason: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    minHeight: touch.minHeight + 4,
    paddingHorizontal: 14,
    paddingVertical: spacing.xs,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  reasonOn: { borderColor: colors.coral },
  reasonIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.neutralSoft,
  },
  reasonIconOn: { backgroundColor: colors.coralSoft },
  radio: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.coralInk },
  radioDot: { width: 12, height: 12, borderRadius: radii.pill, backgroundColor: colors.coralInk },
  also: { paddingHorizontal: 14, borderRadius: 16, backgroundColor: colors.surface, ...shadows.card },
});
