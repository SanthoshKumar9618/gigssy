import React from "react";
import { StyleSheet, View } from "react-native";
import Svg, { G, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { HeroGradient, KeyboardScroll, OfflineBanner, Text } from "../ui";
import { RoundButton } from "./RoundButton";

export interface AuthPageProps {
  title: string;
  /** One short sentence, only when the title doesn't say enough. */
  body?: string;
  /** Shows the back button. */
  onBack?: () => void;
  /** First page of the group: the full logo, in place of the back button. */
  logo?: React.ReactNode;
  /** Right end of the top row, e.g. "Step 1 of 3" or Sign out. */
  right?: React.ReactNode;
  children: React.ReactNode;
  /** Stays in reach of the thumb under a page people read. Forms put their button after the fields. */
  footer?: React.ReactNode;
}

/**
 * One layout for everything before the app opens: sign in, code, sign up, forgot password and the
 * terms (1 Jan 2027). Peach top with the logo's ticket behind the title, then one white sheet
 * from edge to edge. No cards inside the sheet: the fields themselves are the boxes.
 */
export function AuthPage({ title, body, onBack, logo, right, children, footer }: AuthPageProps) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, spacing.sm) + spacing.md;
  return (
    <View style={styles.page}>
      <KeyboardScroll style={styles.page} contentContainerStyle={styles.scroll} bounces={false}>
        <HeroGradient style={[styles.hero, { paddingTop: insets.top + spacing.sm }]}>
          <TicketArt />
          <View style={styles.top}>
            {onBack ? <RoundButton onPress={onBack} /> : logo}
            {right}
          </View>
          <View style={styles.words}>
            <Text variant="display" role="heading" style={styles.title}>
              {title}
            </Text>
            {body ? (
              <Text variant="body" color="inkMuted">
                {body}
              </Text>
            ) : null}
          </View>
        </HeroGradient>
        <View style={[styles.sheet, { paddingBottom: footer ? spacing.lg : bottom + spacing.sm }]}>
          <OfflineBanner />
          {children}
        </View>
      </KeyboardScroll>
      {footer ? <View style={[styles.footer, { paddingBottom: bottom }]}>{footer}</View> : null}
    </View>
  );
}

/** The ticket of the logo (brand/ticket.svg), large and faint. Decoration only. */
function TicketArt() {
  return (
    <View style={styles.art} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width="100%" height="100%" viewBox="277 411 1055 737">
        <Path
          fill={colors.surface}
          opacity={0.7}
          d="M407 411H1084V1148H407C335 1148 277 1090 277 1018V900Q277 876 300 867C337 852 361 820 361 780C361 740 337 707 300 692Q277 683 277 660V541C277 469 335 411 407 411Z"
        />
        <Path
          fill={colors.brandOrange}
          opacity={0.2}
          d="M1084 411H1202C1274 411 1332 469 1332 541V660Q1332 685 1309 692C1270 703 1244 740 1244 780C1244 820 1270 856 1309 868Q1332 875 1332 900V1018C1332 1090 1274 1148 1202 1148H1084Z"
        />
        <G opacity={0.06} fill={colors.brand}>
          <Path d="M590 497H915C945 497 970 522 970 552V580C970 610 945 635 915 635H657C627 635 602 660 602 690V834C602 864 627 889 657 889H757C772 889 784 901 784 916V1016Q784 1028 772 1028H590C526 1028 475 977 475 913V808Q475 791 490 784C503 777 512 765 512 748C512 731 503 718 490 711Q475 704 475 687V612C475 548 526 497 590 497Z" />
          <Path d="M765 703H912C945 703 972 730 972 763V925C972 982 926 1028 869 1028H835Q817 1028 817 1010V865C817 851 806 840 792 840H765C742 840 723 821 723 798V745C723 722 742 703 765 703Z" />
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1 },
  hero: {
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: radii.xl + spacing.xl, // the sheet covers the last part
  },
  art: { position: "absolute", right: -118, bottom: 8, width: 246, height: 172, transform: [{ rotate: "-14deg" }] },
  top: {
    minHeight: touch.minHeight,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  words: { gap: spacing.xs + 2, paddingTop: spacing.sm },
  title: { fontSize: 32, lineHeight: 38 },
  sheet: {
    flexGrow: 1,
    gap: spacing.md + 4,
    marginTop: -radii.xl,
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    backgroundColor: colors.surface,
  },
  footer: {
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    backgroundColor: colors.surface,
    ...shadows.card,
    shadowOffset: { width: 0, height: -6 }, // upwards, over the page
    elevation: 8,
  },
});
