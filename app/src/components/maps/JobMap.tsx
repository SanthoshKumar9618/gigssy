import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../api/client";
import { useGigMap } from "../../api/queries";
import { useT } from "../../i18n";
import { GIG_PINS_ZOOM, gigSpots, kmBetween, mapQuery, onScreen, priceTag, spotKey, type GigPin, type GigSpot } from "../../lib/clusterMap";
import { formatRupeesFromPaise, payUnitLabel } from "../../lib/format";
import type { StartsWhen } from "../../lib/gigFilters";
import type { Coords } from "../../lib/location";
import { colors, spacing, touch } from "../../theme/tokens";
import { Badge, Text } from "../../ui";
import { ChevronRight, X } from "../../ui/icons";
import { CategoryIcon } from "../CategoryIcon";
import type { MapCircle } from "./ClusterLayer";
import { ClusterMap } from "./ClusterMap";
import type { MapView } from "./MapScreen";

const radius = (n: number) => (n >= 50 ? 34 : n >= 10 ? 28 : n >= 2 ? 23 : 20);

/** Several gigs: how many. One gig: what it pays, so a tap isn't needed to find out. */
function circle(spot: GigSpot, picked: boolean): MapCircle {
  const at = { lat: spot.lat, lng: spot.lng, picked };
  return spot.gigs.length === 1
    ? { ...at, label: priceTag(spot.gigs[0].pay_paise), radius: 27, textSize: 13 }
    : { ...at, label: String(spot.count), radius: radius(spot.count) };
}

/**
 * For workers: open gigs around (M5). From afar a circle is an area and a tap moves closer; close
 * by it is a spot (one gig shows its pay), and a tap lists its gigs. Every place is approximate: the API never sends the
 * exact one here.
 */
export function JobMap({
  start,
  categories,
  search,
  starts = null,
  minPay = null,
  onAllWork,
}: {
  start: Coords;
  /** null = every kind of work */
  categories: string[] | null;
  search: string | null;
  starts?: StartsWhen | null;
  minPay?: number | null;
  /** Drops the filters; only given while there is one. */
  onAllWork?: () => void;
}) {
  const { t } = useT();
  const [view, setView] = useState<MapView | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const query = mapQuery("gigs", view);
  const found = useGigMap(query, { categories, starts, minPay }, search);

  const tooFar = (view !== null && query === null) || isApiError(found.error, "MAP_AREA_TOO_LARGE");
  const data = tooFar ? undefined : found.data;
  const spots = useMemo<GigSpot[]>(
    () => (data ? [...data.cells.map((c) => ({ lat: c.lat, lng: c.lng, count: c.count ?? 0, gigs: [] })), ...gigSpots(data.jobs ?? [])] : []),
    [data],
  );
  const circles = useMemo(
    () => spots.map((s) => circle(s, s.gigs.length > 0 && spotKey(s) === picked)),
    [spots, picked],
  );
  const visible = view ? onScreen(spots, view.bounds) : [];
  const shown = visible.reduce((sum, s) => sum + s.count, 0);
  const open = visible.find((s) => s.gigs.length > 0 && spotKey(s) === picked);

  let line = t("feed.finding");
  if (tooFar) line = t("jmap.zoomIn");
  else if (found.isError) line = friendlyMessage(found.error);
  else if (data?.more_jobs) line = t("jmap.more");
  else if (data) line = shown === 0 ? t(onAllWork ? "jmap.noneOfKind" : "jmap.none") : shown === 1 ? t("jmap.one") : t("jmap.many", { n: shown });

  let action: { title: string; onPress: () => void } | undefined;
  if (found.isError && !tooFar) action = { title: t("common.tryAgain"), onPress: () => void found.refetch() };
  else if (data && shown === 0 && onAllWork) action = { title: t("jmap.showAll"), onPress: onAllWork };

  function onCircle(at: Coords, zoom: number): number | null {
    const spot = spots.find((s) => spotKey(s) === spotKey(at));
    if (spot?.gigs.length) {
      setPicked(spotKey(spot));
      return null;
    }
    return Math.min(Math.floor(zoom) + 2, GIG_PINS_ZOOM);
  }

  return (
    <View style={styles.fill}>
      <ClusterMap
        start={start}
        circles={circles}
        tone="gigs"
        view={view}
        onView={setView}
        onCircle={onCircle}
        line={line}
        busy={found.isFetching}
        action={action}
        showMe
      />
      {open ? (
        <GigList gigs={open.gigs} km={kmBetween(start, open)} onClose={() => setPicked(null)} />
      ) : view ? (
        <Text variant="caption" color="inkMuted" style={styles.about}>
          {t("jmap.about")}
        </Text>
      ) : null}
    </View>
  );
}

function GigList({ gigs, km, onClose }: { gigs: GigPin[]; /** From where the map opened: the phone. */ km: number; onClose: () => void }) {
  const { t } = useT();
  return (
    <View style={styles.list}>
      <View style={styles.listHead}>
        <Text variant="label" color="inkMuted" style={styles.fill}>
          {`${gigs[0].area_label} · ${t("ticket.distance", { km: Math.max(km, 0.5).toFixed(1) })}`}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("jmap.close")} onPress={onClose} style={styles.close}>
          <X color={colors.ink} size={20} />
        </Pressable>
      </View>
      <ScrollView style={styles.rows}>
        {gigs.map((g) => (
          <GigRow key={g.job_id} gig={g} />
        ))}
      </ScrollView>
    </View>
  );
}

function GigRow({ gig }: { gig: GigPin }) {
  const router = useRouter();
  const { t } = useT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/jobs/${gig.job_id}`)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <CategoryIcon code={gig.category} />
      <View style={styles.fill}>
        <Text variant="bodyStrong" numberOfLines={2}>
          {gig.title}
        </Text>
        <Text variant="caption" color="inkMuted">
          {`${formatRupeesFromPaise(gig.pay_paise)} ${payUnitLabel(gig.pay_unit)}`}
        </Text>
      </View>
      {gig.urgency === "urgent" ? (
        <Badge label={t("job.urgent")} tone="coral" />
      ) : gig.urgency === "today" ? (
        <Badge label={t("job.today")} tone="amber" />
      ) : null}
      <ChevronRight color={colors.inkFaint} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  about: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm, backgroundColor: colors.surface },
  list: { backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  listHead: { flexDirection: "row", alignItems: "center" },
  close: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
  rows: { maxHeight: 220 }, // about three gigs; the map stays in sight
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, minHeight: 64 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
