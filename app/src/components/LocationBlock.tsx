import React from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";

interface LocationBlockProps {
  unlocked: boolean;
  areaLabel: string;
  exactAddress?: string;
  lat?: number;
  lng?: number;
  panoUrl?: string | null;
}

export function LocationBlock({
  unlocked,
  areaLabel,
  exactAddress,
  lat,
  lng,
  panoUrl,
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
    <View style={styles.box}>
      <Text style={styles.heading}>Location</Text>
      <Text style={styles.area}>{areaLabel}</Text>
      {unlocked && exactAddress ? (
        <>
          <Text style={styles.address}>{exactAddress}</Text>
          <View style={styles.actions}>
            <Pressable style={styles.btn} onPress={openMaps}>
              <Text style={styles.btnText}>Open in Maps</Text>
            </Pressable>
            {panoUrl ? (
              <Pressable style={styles.btnOutline} onPress={() => void Linking.openURL(panoUrl)}>
                <Text style={styles.btnOutlineText}>360° Entrance View</Text>
              </Pressable>
            ) : null}
          </View>
        </>
      ) : (
        <Text style={styles.locked}>
          Exact address, phone &amp; 360° entrance photo reveal after payment unlock.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  heading: { fontSize: 12, color: colors.inkMuted, textTransform: "uppercase" },
  area: { fontSize: 15, fontWeight: "700", color: colors.ink },
  address: { fontSize: 14, color: colors.ink },
  locked: { fontSize: 13, color: colors.inkMuted },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  btn: {
    backgroundColor: colors.teal,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
  btnText: { color: "#FFFFFF", fontWeight: "600", fontSize: 13 },
  btnOutline: {
    borderColor: colors.border,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
  btnOutlineText: { color: colors.ink, fontWeight: "600", fontSize: 13 },
});
