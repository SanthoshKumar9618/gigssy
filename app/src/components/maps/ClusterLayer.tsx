import React, { useMemo } from "react";
import type { Coords } from "../../lib/location";
import type { MapKit } from "../../lib/mapKit";
import { colors } from "../../theme/tokens";

export interface MapCircle extends Coords {
  label: string;
  radius: number;
  /** For labels longer than a number. */
  textSize?: number;
  /** Its gigs are listed under the map. */
  picked?: boolean;
}

/** Workers in teal, gigs in the action colour: the two maps are never mistaken for each other. */
const TONES = {
  workers: { fill: colors.teal, text: colors.onDark },
  gigs: { fill: colors.amber, text: colors.onPrimary },
};

/**
 * One circle with a number per area (M4, M5). It stands in the middle of a square, never where a
 * person or a gig is. Drawn by the map itself, not as React views, so many circles stay smooth
 * on cheap phones.
 */
export function ClusterLayer({
  kit,
  circles,
  tone,
  onPress,
}: {
  kit: MapKit;
  circles: MapCircle[];
  tone: keyof typeof TONES;
  onPress: (at: Coords) => void;
}) {
  const data = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(
    () => ({
      type: "FeatureCollection",
      features: circles.map((c) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [c.lng, c.lat] },
        properties: { label: c.label, radius: c.radius, textSize: c.textSize ?? 15, picked: !!c.picked },
      })),
    }),
    [circles],
  );
  const { GeoJSONSource, Layer } = kit;
  return (
    <GeoJSONSource
      id="circles"
      testID="circles"
      data={data}
      onPress={({ nativeEvent }) => {
        const at = nativeEvent.features[0]?.geometry;
        if (at?.type === "Point") onPress({ lng: at.coordinates[0], lat: at.coordinates[1] });
      }}
    >
      <Layer
        id="circles-fill"
        type="circle"
        paint={{
          "circle-radius": ["get", "radius"],
          "circle-color": ["case", ["get", "picked"], colors.ink, TONES[tone].fill],
          "circle-opacity": 0.94,
          "circle-stroke-color": colors.surface,
          "circle-stroke-width": 3,
        }}
      />
      <Layer
        id="circles-label"
        type="symbol"
        layout={{
          "text-field": ["get", "label"],
          // A font the MapTiler style already loads; a missing font would hide the number.
          "text-font": ["Noto Sans Regular"],
          "text-size": ["get", "textSize"],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        }}
        paint={{ "text-color": ["case", ["get", "picked"], colors.onDark, TONES[tone].text] }}
      />
    </GeoJSONSource>
  );
}
