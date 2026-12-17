import React, { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../i18n";
import { endTime, formatTime, stepHours, timeFrom12h, timeTo12h } from "../lib/time";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Button, Chip, Text } from "../ui";
import { ChevronDown, Clock, Minus, Plus } from "../ui/icons";

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES = [0, 15, 30, 45];
const QUICK_HOURS = ["2", "4", "8", "12"];

function FieldError({ text }: { text?: string }) {
  return text ? (
    <Text variant="caption" color="coralInk" role="alert">
      {text}
    </Text>
  ) : null;
}

/** Start time by tapping hour, minutes and AM / PM. The value stays "HH:MM" in 24-hour time. */
export function TimeField({
  value,
  onChange,
  suggested,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Where the sheet starts when nothing is chosen yet. */
  suggested: string;
  error?: string;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<string | null>(null); // not null = the sheet is open
  const cur = timeTo12h(draft ?? suggested)!;
  const label = t("newJob.startTime");

  return (
    <View style={styles.wrap}>
      <Text variant="label" color="inkMuted">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? formatTime(value) : t("when.choose")}`}
        onPress={() => setDraft(value || suggested)}
        style={({ pressed }) => [styles.field, error ? styles.fieldError : null, pressed && styles.pressed]}
      >
        <Clock color={colors.inkMuted} size={20} />
        <Text variant={value ? "bodyStrong" : "body"} color={value ? "ink" : "inkMuted"} style={styles.flex}>
          {value ? formatTime(value) : t("when.choose")}
        </Text>
        <ChevronDown color={colors.ink} size={20} />
      </Pressable>
      <FieldError text={error} />

      <Modal
        visible={draft != null}
        transparent
        animationType="slide"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setDraft(null)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("feed.closeDistance")}
          style={styles.backdrop}
          onPress={() => setDraft(null)}
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.sheetHead}>
            <Text variant="title">{label}</Text>
            <Text variant="title" color="amberInk" accessibilityLiveRegion="polite">
              {formatTime(timeFrom12h(cur))}
            </Text>
          </View>
          <Text variant="label" color="inkMuted">
            {t("when.hour")}
          </Text>
          <View style={styles.grid}>
            {HOURS.map((h) => (
              <Option
                key={h}
                label={String(h)}
                a11y={t("when.hourN", { n: h })}
                on={cur.h === h}
                onPress={() => setDraft(timeFrom12h({ ...cur, h }))}
              />
            ))}
          </View>
          <Text variant="label" color="inkMuted">
            {t("when.minutes")}
          </Text>
          <View style={styles.grid}>
            {MINUTES.map((m) => (
              <Option
                key={m}
                label={String(m).padStart(2, "0")}
                a11y={t("when.minuteN", { n: m })}
                on={cur.m === m}
                onPress={() => setDraft(timeFrom12h({ ...cur, m }))}
              />
            ))}
          </View>
          <View style={styles.grid}>
            <Option label="AM" on={!cur.pm} onPress={() => setDraft(timeFrom12h({ ...cur, pm: false }))} />
            <Option label="PM" on={cur.pm} onPress={() => setDraft(timeFrom12h({ ...cur, pm: true }))} />
          </View>
          <Button
            title={t("when.done")}
            variant="accent"
            block
            onPress={() => {
              onChange(timeFrom12h(cur));
              setDraft(null);
            }}
          />
        </View>
      </Modal>
    </View>
  );
}

function Option({ label, a11y, on, onPress }: { label: string; a11y?: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.option, on && styles.optionOn]}
    >
      <Text variant="bodyStrong" color={on ? "navy" : "ink"}>
        {label}
      </Text>
    </Pressable>
  );
}

/** How long the gig takes: − and + one hour at a time, common lengths, and when it ends. */
export function HoursField({
  value,
  onChange,
  startTime,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  startTime: string;
  error?: string;
}) {
  const { t } = useT();
  const end = endTime(startTime, Number(value));
  return (
    <View style={styles.wrap}>
      <View style={styles.stepper}>
        <View style={styles.flex}>
          <Text variant="label" color="inkMuted">
            {t("newJob.hours")}
          </Text>
          {end ? (
            <Text variant="caption" color="inkMuted">
              {t(end.nextDay ? "when.endsNextDay" : "when.ends", { time: formatTime(end.time) })}
            </Text>
          ) : null}
        </View>
        <StepButton label={t("when.fewerHours")} off={Number(value) <= 1} onPress={() => onChange(stepHours(value, -1))}>
          <Minus color={colors.ink} size={18} />
        </StepButton>
        <Text variant="money" style={styles.count} accessibilityLiveRegion="polite">
          {value}
        </Text>
        <StepButton label={t("when.moreHours")} off={Number(value) >= 24} onPress={() => onChange(stepHours(value, 1))}>
          <Plus color={colors.ink} size={18} />
        </StepButton>
      </View>
      <View style={styles.chips}>
        {QUICK_HOURS.map((h) => (
          <Chip key={h} label={t("newJob.reviewHours", { n: h })} selected={value === h} onPress={() => onChange(h)} />
        ))}
      </View>
      <FieldError text={error} />
    </View>
  );
}

function StepButton({
  label,
  off,
  onPress,
  children,
}: {
  label: string;
  off: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={off}
      onPress={onPress}
      style={[styles.stepBtn, off && styles.stepOff]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  flex: { flex: 1 },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight + 4,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.md + 2,
  },
  fieldError: { borderColor: colors.coralInk },
  pressed: { backgroundColor: colors.surfaceMuted },
  backdrop: { flex: 1, backgroundColor: colors.scrim },
  sheet: {
    gap: spacing.sm + 4,
    padding: spacing.lg,
    backgroundColor: colors.paper,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
  },
  sheetHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: spacing.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: {
    flexGrow: 1,
    flexBasis: "20%",
    minHeight: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionOn: { backgroundColor: colors.amber, borderColor: colors.amber },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  stepBtn: {
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepOff: { opacity: 0.4 },
  count: { minWidth: 32, textAlign: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
