import React, { useState } from "react";
import { Redirect } from "expo-router";
import { StyleSheet, View } from "react-native";
import { MapScreen, type MapView } from "../src/components/maps/MapScreen";
import { colors, spacing } from "../src/theme/tokens";
import { Text } from "../src/ui";

/** Where the map opens before anyone moves it: the pilot city. */
const BENGALURU = { lat: 12.9716, lng: 77.5946 };

/**
 * Developer page (M2): proves on a real phone that MapLibre and the MapTiler key work, before
 * any real screen depends on them. Not in store builds, so its words are English only.
 */
export default function MapCheckScreen() {
  const [view, setView] = useState<MapView | null>(null);
  if (!__DEV__) return <Redirect href="/" />;
  return (
    <View style={styles.page}>
      <MapScreen start={BENGALURU} onMoved={setView} />
      <View style={styles.status}>
        <Text variant="caption" color="inkMuted">
          {view
            ? `${view.center.lat.toFixed(4)}, ${view.center.lng.toFixed(4)}  zoom ${view.zoom.toFixed(1)}  ${view.byHand ? "moved by hand" : "moved by a button"}`
            : "Move the map to see its position here."}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  status: { padding: spacing.md, backgroundColor: colors.surface },
});
