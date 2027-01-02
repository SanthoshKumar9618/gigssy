import React, { type ReactNode } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { BottomBar, OfflineBanner, Text } from "../ui";
import { CircleCheck, CircleX, Clock, ShieldCheck } from "../ui/icons";

const LOOK = {
  loading: { bg: colors.amberSoft, fg: colors.amberInk, Icon: null },
  waiting: { bg: colors.amberSoft, fg: colors.amberInk, Icon: Clock },
  paid: { bg: colors.tealSoft, fg: colors.tealInk, Icon: CircleCheck },
  failed: { bg: colors.coralSoft, fg: colors.coralInk, Icon: CircleX },
};

/** The full page for each moment of a payment (plan or boost): opening, waiting for the bank,
 * paid, not finished. One look, so people know at once how it ended. */
export function PaymentView({
  state,
  title,
  text,
  children,
  actions,
}: {
  state: keyof typeof LOOK;
  title: string;
  text: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const { bg, fg, Icon } = LOOK[state];
  return (
    <View style={styles.page}>
      <OfflineBanner />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.hero}>
          <View style={[styles.icon, { backgroundColor: bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {Icon ? <Icon color={fg} size={40} strokeWidth={1.8} /> : <ActivityIndicator color={fg} size="large" />}
          </View>
          <Text variant="title" role="heading" style={styles.center}>
            {title}
          </Text>
          <Text variant="body" color="inkMuted" style={styles.center} accessibilityLiveRegion="polite">
            {text}
          </Text>
        </View>
        {children}
      </ScrollView>
      {actions ? <BottomBar>{actions}</BottomBar> : null}
    </View>
  );
}

export function PaymentLine({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text variant="body" color="inkMuted" style={styles.flex}>
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
    </View>
  );
}

export function PaymentNote({ text }: { text: string }) {
  return (
    <View style={styles.note}>
      <ShieldCheck color={colors.tealInk} size={16} />
      <Text variant="caption" color="tealInk" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  scroll: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  hero: { alignItems: "center", gap: spacing.sm + 4, paddingVertical: spacing.md },
  icon: { width: 84, height: 84, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    padding: spacing.sm,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
});
