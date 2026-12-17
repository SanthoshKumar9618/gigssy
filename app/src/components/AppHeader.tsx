import React from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import MARK from "../../assets/images/logo-mark.png";
import { useT } from "../i18n";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { HeroGradient, Logo, Text } from "../ui";
import { ArrowLeft } from "../ui/icons";
import { AlertsButton } from "./AlertsButton";

export interface AppHeaderProps {
  title: string;
  /** Left out on a tab, and where going back makes no sense (a gig that was just posted). */
  onBack?: () => void;
}

/**
 * The top of every page with a title (Visual system v3): back button, title, Gigssy icon.
 * It adds the status-bar height itself, so nothing is drawn under the clock.
 */
export function AppHeader({ title, onBack }: AppHeaderProps) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + spacing.sm }]}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("newJob.back")}
          onPress={onBack}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <ArrowLeft color={colors.ink} size={20} />
        </Pressable>
      ) : null}
      <Text variant="title" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      <Image source={MARK} style={styles.mark} accessibilityRole="image" accessibilityLabel="Gigssy" />
    </View>
  );
}

/** The top of the two home tabs: full logo, alerts, then what that tab needs. */
export function HomeHeader({ children }: { children?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <HeroGradient style={[styles.home, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.homeTop}>
        <Logo size={36} tagline={false} />
        <AlertsButton />
      </View>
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
  back: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  title: { flex: 1 },
  mark: { width: 40, height: 40 },
  home: {
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    borderBottomLeftRadius: radii.xl,
    borderBottomRightRadius: radii.xl,
  },
  homeTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
});
