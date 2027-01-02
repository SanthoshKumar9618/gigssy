import React from "react";
import { Image, StyleSheet, View } from "react-native";
import { type Href, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MARK from "../../assets/images/logo-mark.png";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { HeroGradient, Logo, Text } from "../ui";
import { AlertsButton } from "./AlertsButton";
import { RoundButton } from "./RoundButton";
import { RoleSwitch } from "./RoleSwitch";

export interface AppHeaderProps {
  title: string;
  /** Left out on a tab, and where going back makes no sense (a gig that was just posted). */
  onBack?: () => void;
  /** In place of the Gigssy icon, e.g. "Step 1 of 3". */
  right?: React.ReactNode;
}

/**
 * The top of every page with a title (Visual system v3): back button, title, Gigssy icon.
 * It adds the status-bar height itself, so nothing is drawn under the clock.
 */
export function AppHeader({ title, onBack, right }: AppHeaderProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + spacing.sm }]}>
      {onBack ? <RoundButton onPress={onBack} /> : null}
      <Text variant="title" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      {right ?? <Image source={MARK} style={styles.mark} accessibilityRole="image" accessibilityLabel="Gigssy" />}
    </View>
  );
}

/**
 * The top of the two home tabs: full logo, calendar, alerts, the Find work / Need help switch, then what
 * that tab needs. The design also has a performance button; it waits for a page to open.
 */
export function HomeHeader({ children }: { children?: React.ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <HeroGradient style={[styles.home, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.homeTop}>
        <Logo size={36} tagline={false} />
        <View style={styles.homeButtons}>
          <RoundButton kind="calendar" onPress={() => router.push("/calendar" as Href)} />
          <AlertsButton />
        </View>
      </View>
      <RoleSwitch />
      {children}
    </HeroGradient>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: touch.minHeight + spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: colors.paper,
  },
  title: { flex: 1 },
  mark: { width: 40, height: 40 },
  home: {
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    borderBottomLeftRadius: radii.xl,
    borderBottomRightRadius: radii.xl,
  },
  homeButtons: { flexDirection: "row", gap: spacing.sm },
  homeTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
});
