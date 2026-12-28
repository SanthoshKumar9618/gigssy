import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { useT } from "../../i18n";
import { colors, radii, shadows, spacing, touch } from "../../theme/tokens";
import { LocateFixed, Minus, Plus } from "../../ui/icons";

/** Buttons on top of the map: zoom without two fingers, and "take me to where I am". */
export function MapControls({
  onZoom,
  onLocate,
  locating,
}: {
  onZoom: (step: 1 | -1) => void;
  onLocate: () => void;
  locating: boolean;
}) {
  const { t } = useT();
  return (
    <View style={styles.column}>
      <MapButton label={t("map.zoomIn")} onPress={() => onZoom(1)}>
        <Plus color={colors.ink} size={20} />
      </MapButton>
      <MapButton label={t("map.zoomOut")} onPress={() => onZoom(-1)}>
        <Minus color={colors.ink} size={20} />
      </MapButton>
      <MapButton label={t("map.myLocation")} onPress={onLocate} busy={locating}>
        <LocateFixed color={colors.tealInk} size={20} />
      </MapButton>
    </View>
  );
}

function MapButton({
  label,
  onPress,
  busy = false,
  children,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      {busy ? <ActivityIndicator color={colors.teal} /> : children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  column: { gap: spacing.sm },
  button: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
});
