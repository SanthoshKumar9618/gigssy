import React from "react";
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { colors, spacing } from "../theme/tokens";
import { OfflineBanner } from "./OfflineBanner";

export interface ScreenProps {
  children: React.ReactNode;
  /** Scroll the whole screen (forms, detail pages). Lists use FlatList instead. */
  scroll?: boolean;
  /** Screens under a header only need the bottom edge; full-screen ones need top too. */
  edges?: Edge[];
  style?: StyleProp<ViewStyle>;
}

/** Page wrapper: paper background, standard padding, safe-area insets (notch, gesture bar),
 * and the offline banner. */
export function Screen({ children, scroll = false, edges = ["bottom"], style }: ScreenProps) {
  return (
    <SafeAreaView edges={edges} style={styles.safe}>
      <OfflineBanner />
      {scroll ? (
        <ScrollView
          contentContainerStyle={[styles.content, style]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets // iPhone: the field being typed in stays above the keyboard
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, styles.fill, style]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  fill: { flex: 1 },
  content: { padding: spacing.md, gap: spacing.md },
});
