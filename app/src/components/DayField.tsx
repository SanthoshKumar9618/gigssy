import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { formatDay } from "../lib/format";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Button, Sheet, Text } from "../ui";
import { ChevronDown } from "../ui/icons";
import { MonthBar } from "./MonthBar";
import { MonthGrid } from "./MonthGrid";

/** One day, chosen on a month that slides up. Tapping a day chooses it and closes. */
export function DayField({ label, value, first, last, onChange }: { label: string; value: string; first: string; last: string; onChange: (day: string) => void }) {
  const { t } = useT();
  const [month, setMonth] = useState<string | null>(null); // not null = the sheet is open
  const close = () => setMonth(null);
  return (
    <View style={styles.wrap}>
      <Text variant="label" color="inkMuted">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${formatDay(value)}`}
        onPress={() => setMonth(value.slice(0, 7))}
        style={({ pressed }) => [styles.field, pressed && styles.pressed]}
      >
        <Text variant="bodyStrong" style={styles.flex}>
          {formatDay(value)}
        </Text>
        <ChevronDown color={colors.ink} size={20} />
      </Pressable>
      {month ? (
        <Sheet visible onClose={close} footer={<Button title={t("blocked.cancel")} variant="secondary" block onPress={close} />}>
          <MonthBar month={month} first={first.slice(0, 7)} last={last.slice(0, 7)} onChange={setMonth} />
          <MonthGrid
            month={month}
            first={first}
            last={last}
            isOn={(d) => d === value}
            onPick={(d) => {
              onChange(d);
              close();
            }}
          />
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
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
  pressed: { backgroundColor: colors.surfaceMuted },
});
