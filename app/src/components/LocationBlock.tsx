import React from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { Lock, MapPin } from "../ui/icons";
import { useT } from "../i18n";
import { mapsUrl } from "../lib/maps";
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
  const { t } = useT();
  function openMaps() {
    if (lat == null || lng == null) return;
    void Linking.openURL(mapsUrl(lat, lng, Platform.OS));
  }

  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("loc.title")}
      </Text>
      <View style={styles.area}>
        <MapPin color={colors.inkMuted} size={18} />
        <Text variant="bodyStrong">{areaLabel}</Text>
      </View>
      {unlocked && exactAddress ? (
        <>
          <Text variant="body">{exactAddress}</Text>
          <View style={styles.actions}>
            <Button title={t("loc.openMaps")} variant="secondary" grow onPress={openMaps} />
            {hasPano && onOpenPano ? (
              <Button title={t("loc.pano")} variant="secondary" grow onPress={onOpenPano} />
            ) : null}
          </View>
        </>
      ) : (
        <View style={styles.area}>
          <Lock color={colors.inkFaint} size={16} />
          <Text variant="caption" color="inkMuted" style={styles.flex}>
            {hasPano
              ? t("loc.lockedPano")
              : t("loc.locked")}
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
