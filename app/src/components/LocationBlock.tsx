import React from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { Lock, MapPin } from "../ui/icons";
import { colors, spacing } from "../theme/tokens";
import { Button, Card, Text } from "../ui";

interface LocationBlockProps {
  unlocked: boolean;
  areaLabel: string;
  exactAddress?: string;
  lat?: number;
  lng?: number;
  /** The job has a 360° entrance photo; the button opens the in-app viewer. */
  hasPano?: boolean;
  onOpenPano?: () => void;
}

export function LocationBlock({
  unlocked,
  areaLabel,
  exactAddress,
  lat,
  lng,
  hasPano,
  onOpenPano,
}: LocationBlockProps) {
  function openMaps() {
    if (lat == null || lng == null) return;
    const url =
      Platform.OS === "ios"
        ? `http://maps.apple.com/?ll=${lat},${lng}`
        : `https://maps.google.com/?q=${lat},${lng}`;
    void Linking.openURL(url);
  }

  return (
    <Card>
      <Text variant="label" color="inkMuted">
        Location
      </Text>
      <View style={styles.area}>
        <MapPin color={colors.inkMuted} size={18} />
        <Text variant="bodyStrong">{areaLabel}</Text>
      </View>
      {unlocked && exactAddress ? (
        <>
          <Text variant="body">{exactAddress}</Text>
          <View style={styles.actions}>
            <Button title="Open in Maps" variant="accent" onPress={openMaps} />
            {hasPano && onOpenPano ? (
              <Button title="360° entrance view" variant="secondary" onPress={onOpenPano} />
            ) : null}
          </View>
        </>
      ) : (
        <View style={styles.area}>
          <Lock color={colors.inkFaint} size={16} />
          <Text variant="caption" color="inkMuted" style={styles.flex}>
            {hasPano
              ? "Exact address, map pin and the 360° entrance photo appear after you unlock."
              : "Exact address and map pin appear after you unlock."}
          </Text>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  area: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  flex: { flex: 1 },
});
