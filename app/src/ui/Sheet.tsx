import React from "react";
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../i18n";
import { colors, radii, spacing } from "../theme/tokens";

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  /** A request is on its way: closing can't call it back, so the sheet waits for the answer. */
  busy?: boolean;
  /** The buttons under the scrolling part. */
  footer: React.ReactNode;
  children: React.ReactNode;
}

/** A panel that slides up over the page for one question: apply, cancel, mark done. */
export function Sheet({ visible, onClose, busy = false, footer, children }: SheetProps) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      {/* The sheet's own window isn't resized for the keyboard, on Android either. */}
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("feed.closeDistance")} style={styles.backdrop} onPress={close} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>{footer}</View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { flex: 1, minHeight: 48, backgroundColor: colors.scrim },
  sheet: {
    flexShrink: 1,
    marginTop: -radii.xl, // the scrim also shows behind the round corners
    backgroundColor: colors.paper,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
  },
  handle: { alignSelf: "center", width: 40, height: 4, marginTop: 10, borderRadius: radii.pill, backgroundColor: colors.borderStrong },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: spacing.sm + 4, paddingHorizontal: 20, paddingTop: spacing.sm + 2, paddingBottom: spacing.sm },
  footer: { gap: spacing.sm, paddingHorizontal: 20, paddingTop: spacing.sm + 4 },
});
