import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, spacing } from "../theme/tokens";

const NOTCH = 24;

export interface TicketDividerProps {
  /** The card's side padding: the line runs through it, so the notches sit on the card's edge. */
  bleed?: number;
}

/**
 * The tear line of a ticket, like the one in the logo: dashes with a half-circle cut out of each
 * side. The cut-outs are page-coloured circles, so the card has to sit on the paper background.
 * Decorative: screen readers skip it.
 */
export function TicketDivider({ bleed = 0 }: TicketDividerProps) {
  return (
    <View
      testID="ticket-divider"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ marginHorizontal: -bleed }}
    >
      {/* Phones can't dash one side of a box, so a dashed box is cut off below its top edge. */}
      <View style={styles.clip}>
        <View style={styles.dash} />
      </View>
      <View style={[styles.notch, styles.left]} />
      <View style={[styles.notch, styles.right]} />
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { height: 2, overflow: "hidden", marginHorizontal: NOTCH / 2 + spacing.xs },
  dash: { height: 8, borderWidth: 2, borderStyle: "dashed", borderColor: colors.borderStrong },
  notch: {
    position: "absolute",
    top: 1 - NOTCH / 2,
    width: NOTCH,
    height: NOTCH,
    borderRadius: NOTCH / 2,
    backgroundColor: colors.paper,
  },
  left: { left: -NOTCH / 2 },
  right: { right: -NOTCH / 2 },
});
