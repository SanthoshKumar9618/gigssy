import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { caseNumber, caseState, type Dispute, kindLabel } from "../lib/disputes";
import { shortWhen } from "../lib/notifications";
import { colors, radii, shadows, spacing } from "../theme/tokens";
import { Badge, Text, TicketDivider } from "../ui";

/** One case in a list: what it is about, whose turn it is and when it last changed. */
export function CaseCard({ dispute: d, onPress }: { dispute: Dispute; onPress: () => void }) {
  const { t } = useT();
  const state = caseState(d);
  const title = t(kindLabel(d.kind));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${caseNumber(d)}, ${t(state.label)}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <Text variant="bodyStrong" style={styles.flex}>
          {title}
        </Text>
        <Badge label={t(state.label)} tone={state.tone} />
      </View>
      <Text variant="caption" color="inkMuted">
        {[d.job_title, caseNumber(d)].filter(Boolean).join(" · ")}
      </Text>
      <TicketDivider bleed={spacing.md} />
      <View style={styles.row}>
        <Text variant="caption" color="inkMuted" style={styles.flex}>
          {t("case.updated", { when: shortWhen(d.updated_at) })}
        </Text>
        <Text variant="caption" color="amberInk">
          {t("case.open")}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm + 2,
    padding: spacing.md,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    overflow: "hidden",
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
