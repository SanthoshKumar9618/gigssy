import React, { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { useT } from "../i18n";
import { Card } from "./Card";

/** Breathes slowly, so a slow network doesn't look like a frozen app. Still for people who
 * turned motion off on their phone. */
function usePulse(): Animated.Value {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let stopped = false;
    const step = (toValue: number) => Animated.timing(opacity, { toValue, duration: 800, useNativeDriver: true });
    const pulse = Animated.loop(Animated.sequence([step(0.5), step(1)]));
    void AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (!still && !stopped) pulse.start();
    });
    return () => {
      stopped = true;
      pulse.stop();
    };
  }, [opacity]);
  return opacity;
}

function Bar({ width, height = 10 }: { width: DimensionValue; height?: number }) {
  return <View style={[styles.bar, { width, height }]} />;
}

/** Grey shapes where a gig card will be: the page keeps its layout when the real ones arrive. */
export function SkeletonCard() {
  return (
    <Card style={styles.card}>
      <View style={styles.top}>
        <View style={styles.tile} />
        <View style={styles.lines}>
          <Bar width="40%" />
          <Bar width="80%" height={14} />
          <Bar width="60%" />
        </View>
      </View>
      <Bar width="35%" height={18} />
    </Card>
  );
}

/** For lists of cards. A page that isn't a list of cards keeps `LoadingState`. */
export function SkeletonList({ label: given, count = 3 }: { label?: string; count?: number }) {
  const { t } = useT();
  const opacity = usePulse();
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={given ?? t("common.loading")}
      style={[styles.list, { opacity }]}
    >
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, gap: spacing.md, overflow: "hidden", paddingTop: spacing.xs },
  card: { minHeight: 150, justifyContent: "space-between" },
  top: { flexDirection: "row", gap: spacing.md },
  tile: { width: 44, height: 44, borderRadius: radii.md + 2, backgroundColor: colors.surfaceMuted },
  lines: { flex: 1, gap: spacing.sm, paddingTop: spacing.xs },
  bar: { borderRadius: 6, backgroundColor: colors.surfaceMuted },
});
