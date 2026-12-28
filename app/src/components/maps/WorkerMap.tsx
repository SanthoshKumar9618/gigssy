import React, { useMemo, useState } from "react";
import { friendlyMessage, isApiError } from "../../api/client";
import { useWorkerAreas } from "../../api/queries";
import { useT } from "../../i18n";
import { mapQuery, onScreen } from "../../lib/clusterMap";
import type { Coords } from "../../lib/location";
import { ClusterMap } from "./ClusterMap";
import type { MapView } from "./MapScreen";

/** Bigger band, bigger circle. The API decides the bands. */
const RADIUS: Record<string, number> = { "3+": 20, "5+": 23, "10+": 27, "20+": 31, "50+": 36 };
const CLOSEST_USEFUL_ZOOM = 13; // squares don't get smaller after 12

/** For clients: roughly how many workers are around (M4). */
export function WorkerMap({ start, category }: { start: Coords; category: string | null }) {
  const { t } = useT();
  const [view, setView] = useState<MapView | null>(null);
  const query = mapQuery("workers", view);
  const areas = useWorkerAreas(query, category);

  const tooFar = (view !== null && query === null) || isApiError(areas.error, "MAP_AREA_TOO_LARGE");
  const cells = tooFar ? undefined : areas.data;
  const circles = useMemo(
    () => (cells ?? []).map((c) => ({ lat: c.lat, lng: c.lng, label: c.count_band ?? "", radius: RADIUS[c.count_band ?? ""] ?? 20 })),
    [cells],
  );
  const shown = view ? onScreen(circles, view.bounds).length : 0;

  let line = t("wmap.looking");
  if (tooFar) line = t("wmap.zoomIn");
  else if (areas.isError) line = friendlyMessage(areas.error);
  else if (cells) line = shown === 0 ? t("wmap.none") : shown === 1 ? t("wmap.oneArea") : t("wmap.areas", { n: shown });

  return (
    <ClusterMap
      start={start}
      circles={circles}
      tone="workers"
      view={view}
      onView={setView}
      onCircle={(_at, zoom) => (zoom >= CLOSEST_USEFUL_ZOOM ? null : Math.min(zoom + 1, CLOSEST_USEFUL_ZOOM))}
      line={line}
      busy={areas.isFetching}
      action={areas.isError && !tooFar ? { title: t("common.tryAgain"), onPress: () => void areas.refetch() } : undefined}
    />
  );
}
