import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useReminders } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { DayField } from "../src/components/DayField";
import { TimeField } from "../src/components/WhenFields";
import { useT } from "../src/i18n";
import { BEFORE, type Before, calendarOn, isDay, lastDay, MAX_TEXT, type Reminder, reminderAt, timeOf, tooLate } from "../src/lib/reminders";
import { istDateKey, suggestedStart } from "../src/lib/time";
import { makeUuid } from "../src/lib/uuid";
import { colors, spacing } from "../src/theme/tokens";
import { BottomBar, Button, Chip, ErrorState, LoadingState, Screen, Text, TextField, TextLink } from "../src/ui";

/** Calendar → Add reminder, or one that is there: `?day=` is the day it opens on, `?id=` the one to change. */
export default function ReminderScreen() {
  const { t } = useT();
  const params = useLocalSearchParams<{ day?: string; id?: string }>();
  const today = istDateKey();
  const day = isDay(params.day) ? params.day : today;
  const list = useReminders(day.slice(0, 7), !!params.id);
  if (!params.id) return <Form day={day < today ? today : day} />;
  if (list.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(list)) {
    return <ErrorState message={friendlyMessage(list.error)} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  }
  const old = list.data.items.find((r) => r.reminder_id === params.id);
  if (!old) return <ErrorState message={t("rem.gone")} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  return <Form key={old.reminder_id} day={day} old={old} />;
}

function Form({ day: startDay, old }: { day: string; old?: Reminder }) {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const today = istDateKey();
  const [id] = useState(() => old?.reminder_id ?? makeUuid()); // one id, so a second try saves the same one
  const [text, setText] = useState(old?.text ?? "");
  const [day, setDay] = useState(startDay);
  const [time, setTime] = useState(() => (old ? timeOf(old.at) : suggestedStart(startDay === today ? 0 : 1)));
  const [before, setBefore] = useState<Before>((old?.minutes_before as Before | undefined) ?? 0);
  const [errors, setErrors] = useState<{ text?: string; when?: string; save?: string }>({});

  const done = (on: string) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.reminders });
    router.dismissTo(calendarOn(on, Date.now()));
  };
  const save = useMutation({
    mutationFn: (body: { text: string; at: string; minutes_before: Before }) =>
      api.put("/v1/me/reminders/{reminder_id}", { path: { reminder_id: id }, body }),
    onSuccess: () => done(day),
    onError: (err) => setErrors({ save: friendlyMessage(err) }),
  });
  const remove = useMutation({
    mutationFn: () => api.delete("/v1/me/reminders/{reminder_id}", { path: { reminder_id: id } }),
    onSuccess: () => done(startDay),
    onError: (err) => setErrors({ save: friendlyMessage(err) }),
  });
  const busy = save.isPending || remove.isPending;

  function onSave() {
    const at = reminderAt(day, time);
    // Only the words of one that was told already may still change.
    const moved = !old || new Date(at).getTime() !== new Date(old.at).getTime() || before !== old.minutes_before;
    const wrong = {
      text: text.trim() ? undefined : t("rem.needText"),
      when: moved && tooLate(at, before) ? t("err.REMINDER_PAST") : undefined,
    };
    setErrors(wrong);
    if (!wrong.text && !wrong.when) save.mutate({ text: text.trim(), at, minutes_before: before });
  }

  function onDelete() {
    Alert.alert(t("rem.deleteTitle"), text.trim() || undefined, [
      { text: t("drafts.keep"), style: "cancel" },
      { text: t("drafts.delete"), style: "destructive", onPress: () => remove.mutate() },
    ]);
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <TextField
          label={t("rem.what")}
          placeholder={t("rem.example")}
          value={text}
          onChangeText={setText}
          maxLength={MAX_TEXT}
          error={errors.text}
          autoFocus={!old}
        />
        <View style={styles.row}>
          <View style={styles.flex}>
            <DayField label={t("rem.day")} value={day} first={startDay < today ? startDay : today} last={lastDay()} onChange={setDay} />
          </View>
          <View style={styles.flex}>
            <TimeField label={t("rem.time")} value={time} onChange={setTime} suggested={time} />
          </View>
        </View>
        <View style={styles.group}>
          <Text variant="label" color="inkMuted" accessibilityRole="header">
            {t("rem.when")}
          </Text>
          <View style={styles.chips}>
            {BEFORE.map((b) => (
              <Chip key={b} label={t(`rem.before${b}`)} asWritten selected={before === b} onPress={() => setBefore(b)} />
            ))}
          </View>
          {errors.when ? (
            <Text variant="caption" color="coralInk" role="alert">
              {errors.when}
            </Text>
          ) : null}
        </View>
        {old ? <TextLink title={t("rem.delete")} color="coralInk" onPress={busy ? () => undefined : onDelete} /> : null}
      </Screen>
      <BottomBar>
        {errors.save ? (
          <Text variant="caption" color="coralInk" role="alert">
            {errors.save}
          </Text>
        ) : null}
        <Button title={t("rem.save")} block loading={busy} onPress={onSave} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  row: { flexDirection: "row", gap: spacing.sm + 4 },
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
