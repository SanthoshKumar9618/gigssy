import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { type DisputeKind, kindLabel } from "../lib/disputes";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";

interface KindChoiceProps {
  /** What the question is, for screen readers. */
  label: string;
  kinds: readonly DisputeKind[];
  value: DisputeKind | null;
  onChange: (kind: DisputeKind) => void;
}

/** What a help case is about: one choice out of a short list. */
export function KindChoice({ label, kinds, value, onChange }: KindChoiceProps) {
  const { t } = useT();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.kinds}>
      {kinds.map((k) => {
        const on = value === k;
        return (
          <Pressable
            key={k}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(k)}
            style={[styles.kind, on && styles.kindOn]}
          >
            <Text variant={on ? "bodyStrong" : "body"} style={styles.flex}>
              {t(kindLabel(k))}
            </Text>
            <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.dot} /> : null}</View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  kinds: { gap: spacing.sm },
  kind: {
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
  kindOn: { borderColor: colors.amber },
  radio: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.amberInk },
  dot: { width: 12, height: 12, borderRadius: radii.pill, backgroundColor: colors.amberInk },
});
