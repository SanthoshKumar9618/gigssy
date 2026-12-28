import React, { useRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { Coords } from "../../lib/location";
import { mapKit } from "../../lib/mapKit";
import { colors, spacing, touch } from "../../theme/tokens";
import { Text } from "../../ui";
import { ClusterLayer, type MapCircle } from "./ClusterLayer";
import { MapScreen, type MapScreenHandle, type MapView } from "./MapScreen";

export const START_ZOOM = 11;

/**
 * A map with numbered circles and one line that says what it shows (M4, M5). The owner asks the
 * API once per stop of the map; React Query cancels a request the map has already moved away
 * from, so an old answer never lands on a new place.
 */
export function ClusterMap({
  start,
  circles,
  tone,
  view,
  onView,
  onCircle,
  line,
  busy,
  action,
  showMe,
}: {
  start: Coords;
  circles: MapCircle[];
  tone: "workers" | "gigs";
  view: MapView | null;
  onView: (view: MapView) => void;
  /** Return the zoom to go to, or null to stay. */
  onCircle: (at: Coords, zoom: number) => number | null;
  line: string;
  busy: boolean;
  /** What can be done about the line, when something can: try again, show all work. */
  action?: { title: string; onPress: () => void };
  /** The phone's own dot from the start. Only where location is already allowed. */
  showMe?: boolean;
}) {
  const map = useRef<MapScreenHandle>(null);
  const kit = mapKit();

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <MapScreen ref={map} start={start} zoom={START_ZOOM} showMe={showMe} onReady={onView} onMoved={onView}>
          {kit ? (
            <ClusterLayer
              kit={kit}
              circles={circles}
              tone={tone}
              onPress={(at) => {
                const zoom = onCircle(at, view?.zoom ?? START_ZOOM);
                if (zoom !== null) map.current?.goTo(at, zoom);
              }}
            />
          ) : null}
        </MapScreen>
      </View>
      {view ? (
        // The circles are drawn inside the map, where a screen reader can't go: this line says it.
        <View style={styles.status} role="status" accessibilityLiveRegion="polite">
          {busy ? <ActivityIndicator color={colors.teal} /> : null}
          <Text variant="bodyStrong" style={styles.fill}>
            {line}
          </Text>
          {action && !busy ? (
            <Pressable accessibilityRole="button" onPress={action.onPress} style={styles.action}>
              <Text variant="bodyStrong" color="tealInk">
                {action.title}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    backgroundColor: colors.surface,
  },
  action: { minHeight: touch.minHeight, justifyContent: "center" },
});
