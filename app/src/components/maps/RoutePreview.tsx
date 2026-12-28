import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../api/client";
import { useRoute } from "../../api/queries";
import { useT } from "../../i18n";
import { locateOnce, positionIfAllowed, type Coords } from "../../lib/location";
import { mapKit, mapReady, type MapKit } from "../../lib/mapKit";
import { colors, radii, spacing, touch } from "../../theme/tokens";
import { Button, Text } from "../../ui";
import { MapScreen, type MapBounds } from "./MapScreen";

/**
 * The way by road from the worker to the gig (M6b): a small map, distance and time. Shown only
 * where the server already gave the exact address; it checks the same rule again for the route.
 * Navigate stands beside it and needs none of this.
 */
export function RoutePreview({ jobId, to }: { jobId: string; to: Coords }) {
  const { t } = useT();
  const [from, setFrom] = useState<Coords | null>(null);
  const [asking, setAsking] = useState(true);
  const [problem, setProblem] = useState<"denied" | "unavailable" | null>(null);
  const route = useRoute(jobId, from);

  // Already allowed: show the way at once. Otherwise wait for a tap; reading a gig asks nothing.
  useEffect(() => {
    let here = true;
    void positionIfAllowed().then((at) => {
      if (!here) return;
      setFrom(at);
      setAsking(false);
    });
    return () => {
      here = false;
    };
  }, []);

  async function ask() {
    setAsking(true);
    const at = await locateOnce();
    setAsking(false);
    if (typeof at === "string") return setProblem(at);
    setProblem(null);
    setFrom(at);
  }

  if (asking || (from && route.isPending)) {
    return (
      <View style={styles.row}>
        <ActivityIndicator color={colors.teal} />
        <Text variant="caption" color="inkMuted">
          {t("route.finding")}
        </Text>
      </View>
    );
  }
  if (!from) {
    return (
      <View style={styles.block}>
        {problem ? (
          <Text variant="caption" color="inkMuted">
            {t(problem === "denied" ? "route.denied" : "route.noFix")}
          </Text>
        ) : null}
        <Button title={t("route.show")} variant="secondary" onPress={() => void ask()} />
      </View>
    );
  }
  if (!route.data) {
    const final = isApiError(route.error, "NO_ROUTE") || isApiError(route.error, "ADDRESS_LOCKED");
    return (
      <View style={styles.row}>
        <Text variant="caption" color="inkMuted" style={styles.flex}>
          {final ? friendlyMessage(route.error) : t("route.down")}
        </Text>
        {final ? null : (
          <Pressable accessibilityRole="button" onPress={() => void route.refetch()} style={styles.retry}>
            <Text variant="bodyStrong" color="tealInk">
              {t("common.tryAgain")}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }

  const { distance_m, duration_s, line, attribution } = route.data;
  const minutes = Math.max(1, Math.round(duration_s / 60));
  const km = (distance_m / 1000).toFixed(1);
  return (
    <View style={styles.block}>
      <RouteMap line={line as [number, number][]} from={from} to={to} />
      <Text variant="bodyStrong">
        {minutes < 60
          ? t("route.short", { km, min: minutes })
          : t("route.long", { km, h: Math.floor(minutes / 60), min: minutes % 60 })}
      </Text>
      <Text variant="caption" color="inkMuted">
        {`${t("route.noTraffic")} ${attribution}`}
      </Text>
    </View>
  );
}

function RouteMap({ line, from, to }: { line: [number, number][]; from: Coords; to: Coords }) {
  const { t } = useT();
  const kit = mapReady() ? mapKit() : null;
  const fit = useMemo(() => boundsOf([...line, [from.lng, from.lat], [to.lng, to.lat]]), [line, from, to]);
  if (!kit) return null; // the numbers below still help
  return (
    <View style={styles.map} accessible accessibilityRole="image" accessibilityLabel={t("route.map")}>
      <MapScreen still start={to} fit={fit}>
        <RouteLayers kit={kit} line={line} from={from} to={to} />
      </MapScreen>
    </View>
  );
}

function boundsOf(points: [number, number][]): MapBounds {
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  // A gig round the corner: keep about 300 m in view, or the map would open on one house.
  const lngPad = Math.max(0, 0.003 - (Math.max(...lngs) - Math.min(...lngs))) / 2;
  const latPad = Math.max(0, 0.003 - (Math.max(...lats) - Math.min(...lats))) / 2;
  return {
    west: Math.min(...lngs) - lngPad,
    east: Math.max(...lngs) + lngPad,
    south: Math.min(...lats) - latPad,
    north: Math.max(...lats) + latPad,
  };
}

function RouteLayers({ kit, line, from, to }: { kit: MapKit; line: [number, number][]; from: Coords; to: Coords }) {
  const { GeoJSONSource, Layer } = kit;
  const way: GeoJSON.Feature = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } };
  const end = (at: Coords, gig: boolean): GeoJSON.Feature => ({
    type: "Feature",
    properties: { color: gig ? colors.amber : colors.navy, radius: gig ? 10 : 7 },
    geometry: { type: "Point", coordinates: [at.lng, at.lat] },
  });
  return (
    <>
      <GeoJSONSource id="route" testID="route" data={way}>
        <Layer
          id="route-edge"
          type="line"
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": colors.surface, "line-width": 8 }}
        />
        <Layer
          id="route-line"
          type="line"
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": colors.teal, "line-width": 5 }}
        />
      </GeoJSONSource>
      <GeoJSONSource
        id="route-ends"
        testID="route-ends"
        data={{ type: "FeatureCollection", features: [end(from, false), end(to, true)] }}
      >
        <Layer
          id="route-ends-dot"
          type="circle"
          paint={{
            "circle-color": ["get", "color"],
            "circle-radius": ["get", "radius"],
            "circle-stroke-color": colors.surface,
            "circle-stroke-width": 3,
          }}
        />
      </GeoJSONSource>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  block: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: touch.minHeight },
  retry: { minHeight: touch.minHeight, justifyContent: "center" },
  map: { height: 200, borderRadius: radii.md, overflow: "hidden" },
});
