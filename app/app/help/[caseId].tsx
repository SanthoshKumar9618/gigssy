import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useDispute, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { useT } from "../../src/i18n";
import { caseNumber, caseState, caseStep, kindLabel, MESSAGE_MAX } from "../../src/lib/disputes";
import { clock } from "../../src/lib/format";
import { dayLabel, shortWhen } from "../../src/lib/notifications";
import { makeUuid } from "../../src/lib/uuid";
import { colors, radii, shadows, spacing, touch, type } from "../../src/theme/tokens";
import { Badge, BottomBar, Button, Card, ErrorState, LoadingState, OfflineBanner, Text } from "../../src/ui";
import { SendHorizontal } from "../../src/ui/icons";

const STEPS = ["case.stepOpened", "case.stepReview", "case.stepDecided"] as const;

/** One case (redesign 6.2): where it stands, what was written, and the reply box while it runs. */
export default function CaseScreen() {
  const { caseId } = useLocalSearchParams<{ caseId: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const queryClient = useQueryClient();
  const dispute = useDispute(caseId);
  const replyHours = useMeta().data?.support?.reply_hours;
  const [draft, setDraft] = useState("");
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // One id per text: trying again after a lost answer can't post the same message twice.
  const sending = useRef<{ text: string; id: string } | null>(null);

  const number = dispute.data ? caseNumber(dispute.data) : null;
  useEffect(() => {
    if (number) navigation.setOptions({ title: t("case.title", { number }) });
  }, [navigation, number, t]);

  const reply = useMutation({
    mutationFn: (text: string) => {
      if (sending.current?.text !== text) sending.current = { text, id: makeUuid() };
      return api.post("/v1/disputes/{dispute_id}/messages", {
        path: { dispute_id: caseId! },
        body: { message_id: sending.current.id, message: text },
      });
    },
    onSuccess: (now) => {
      sending.current = null;
      setDraft("");
      queryClient.setQueryData(queryKeys.dispute(now.dispute_id), now);
      void queryClient.invalidateQueries({ queryKey: queryKeys.disputes, exact: true });
    },
    // It may have been decided meanwhile; the page then shows the decision instead of the box.
    onError: () => void dispute.refetch(),
  });

  if (dispute.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(dispute)) {
    return (
      <ErrorState message={friendlyMessage(dispute.error)} onRetry={() => void dispute.refetch()} retrying={dispute.isFetching} />
    );
  }
  const d = dispute.data;
  const state = caseState(d);
  const step = caseStep(d);
  const text = draft.trim();

  return (
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <OfflineBanner />
      <ScrollView
        ref={scroll}
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        <RefreshNote query={dispute} />
        <Card>
          <View style={styles.row}>
            <Text variant="bodyStrong" style={styles.flex}>
              {t(kindLabel(d.kind))}
            </Text>
            <Badge label={t(state.label)} tone={state.tone} />
          </View>
          <Text variant="caption" color="inkMuted">
            {[d.job_title, t("case.openedOn", { when: shortWhen(d.created_at) })].filter(Boolean).join(" · ")}
          </Text>
        </Card>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t(STEPS[step - 1]!)}
          accessibilityValue={{ min: 1, max: 3, now: step }}
          style={styles.steps}
        >
          {STEPS.map((key, i) => (
            <View key={key} style={styles.step}>
              <View style={[styles.bar, i < step && styles.barOn]} />
              <Text variant="caption" color={i < step ? "ink" : "inkMuted"}>
                {t(key)}
              </Text>
            </View>
          ))}
        </View>
        {d.messages.map((m) => {
          const mine = m.author === "user";
          return (
            <View key={m.message_id} style={[styles.message, mine ? styles.right : styles.left]}>
              {mine ? null : (
                <Text variant="caption" color="tealInk">
                  {t("case.support")}
                </Text>
              )}
              <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                <Text variant="body" color={mine ? "onPrimary" : "ink"}>
                  {m.body}
                </Text>
              </View>
              <Text variant="caption" color="inkMuted">
                {`${dayLabel(m.created_at)}, ${clock(new Date(m.created_at))}`}
              </Text>
            </View>
          );
        })}
        {d.status === "open" && replyHours ? (
          <Text variant="caption" color="inkMuted">
            {t("case.replyWithin", { hours: replyHours })}
          </Text>
        ) : null}
      </ScrollView>
      {d.status === "resolved" ? (
        <BottomBar>
          <Text variant="caption" color="inkMuted">
            {t("case.closed")}
          </Text>
          <Button
            title={t("case.newOne")}
            variant="secondary"
            block
            onPress={() => router.push(`/help/new?jobId=${d.job_id}` as Href)}
          />
        </BottomBar>
      ) : (
        <View style={{ paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }}>
          {reply.isError ? (
            <Text variant="caption" color="coralInk" role="alert" style={styles.problem}>
              {friendlyMessage(reply.error)}
            </Text>
          ) : null}
          <View style={styles.composer}>
            <TextInput
              accessibilityLabel={t("case.reply")}
              value={draft}
              onChangeText={setDraft}
              placeholder={t("case.reply")}
              placeholderTextColor={colors.inkMuted}
              maxFontSizeMultiplier={2}
              maxLength={MESSAGE_MAX}
              multiline
              style={styles.input}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.send")}
              accessibilityState={{ disabled: !text || reply.isPending, busy: reply.isPending }}
              disabled={!text || reply.isPending}
              onPress={() => reply.mutate(text)}
              style={[styles.send, !text || reply.isPending ? styles.sendOff : null]}
            >
              <SendHorizontal color={colors.onPrimary} size={20} />
            </Pressable>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  content: { gap: spacing.sm + 4, padding: spacing.md, flexGrow: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  steps: { flexDirection: "row", gap: spacing.xs },
  step: { flex: 1, gap: spacing.xs, alignItems: "center" },
  bar: { alignSelf: "stretch", height: 5, borderRadius: radii.pill, backgroundColor: colors.track },
  barOn: { backgroundColor: colors.amber },
  message: { maxWidth: "82%", gap: 3 },
  left: { alignSelf: "flex-start", alignItems: "flex-start" },
  right: { alignSelf: "flex-end", alignItems: "flex-end" },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18 },
  mine: { backgroundColor: colors.amber, borderBottomRightRadius: 6 },
  theirs: { backgroundColor: colors.surface, borderBottomLeftRadius: 6, ...shadows.card },
  problem: { paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.sm + 4,
    paddingVertical: 6,
    paddingRight: 6,
    paddingLeft: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  input: { flex: 1, minHeight: touch.minHeight, maxHeight: 120, ...type.body, color: colors.ink },
  send: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.amber,
  },
  sendOff: { opacity: 0.4 },
});
