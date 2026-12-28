import React, { useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { openLink } from "../lib/links";
import MapView, { Marker } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../i18n";
import { addressAt, type FoundAddress } from "../lib/addresses";
import { preciseFix, type Coords, type Place } from "../lib/location";
import { mapReady } from "../lib/mapKit";
import { mapsUrl, metresBetween } from "../lib/maps";
import { MAP_AVAILABLE } from "../lib/mapSupport";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Button, Card, Text } from "../ui";
import { MapPin, X } from "../ui/icons";
import { LocationSearch, splitAddress } from "./maps/LocationSearch";
import { MapScreen, type MapScreenHandle } from "./maps/MapScreen";

/** About 400 m across: streets and buildings are readable. */
const ZOOM = { latitudeDelta: 0.004, longitudeDelta: 0.004 };
/** The same view in MapLibre's own unit. */
const STREET = 16;
/** The map stopped this long ago: the person has chosen, so look the address up. */
export const SETTLE_MS = 600;
/** Smaller moves are rounding, not a finger. */
const SAME_PLACE_M = 3;
const BENGALURU: Coords = { lat: 12.9716, lng: 77.5946 };
const region = (c: Coords) => ({ latitude: c.lat, longitude: c.lng, ...ZOOM });

/**
 * Where the gig is (17 Dec 2026): a small map with the pin and the address it stands on.
 * The pin starts at the phone; "Choose on map" moves it anywhere, so a gig can be posted
 * from home for another place.
 *
 * M3 (22 Dec 2026): MapLibre draws the map where the build has it. The Google map stays as the
 * second choice (Expo Go, older builds) until MapLibre has been checked on real phones.
 */
export function PlaceCard({
  pin,
  address,
  onPick,
  error,
}: {
  pin: Coords | null;
  /** The address the phone found for the pin; "" while looking or when it has none. */
  address: string;
  /** With the address when the picker already knows it, so nobody has to ask twice. */
  onPick: (at: Coords, place?: Place) => void;
  error?: string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const libre = mapReady();
  const canPoint = libre || MAP_AVAILABLE;

  async function here() {
    setProblem(null);
    setLocating(true);
    try {
      onPick(await preciseFix());
    } catch {
      setProblem(t("newJob.gpsFailed"));
    } finally {
      setLocating(false);
    }
  }

  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("place.title")}
      </Text>
      {/* Not while the big map is open: two live maps are too much for a cheap phone. */}
      {pin && canPoint && !open ? (
        // A picture, not a second map to drag; the button below opens the real one.
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.preview}>
          {libre ? (
            <>
              <MapScreen key={`${pin.lat},${pin.lng}`} still start={pin} zoom={STREET} />
              <CentrePin size={34} />
            </>
          ) : (
            <MapView
              style={styles.fill}
              region={region(pin)}
              liteMode
              scrollEnabled={false}
              zoomEnabled={false}
              rotateEnabled={false}
              pitchEnabled={false}
              toolbarEnabled={false}
            >
              <Marker coordinate={{ latitude: pin.lat, longitude: pin.lng }} />
            </MapView>
          )}
        </View>
      ) : null}
      <View style={styles.row}>
        <MapPin color={colors.tealInk} size={18} />
        <Text variant="body" style={styles.fill}>
          {address || (pin ? `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : t("newJob.notPinned"))}
        </Text>
      </View>
      {error || problem ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error ?? problem}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Button title={canPoint ? t("place.choose") : t("place.search")} variant="secondary" grow onPress={() => setOpen(true)} />
        <Button title={t("place.here")} variant="ghost" grow loading={locating} onPress={() => void here()} />
      </View>
      {open ? (
        <PlaceModal
          start={pin}
          startAddress={address}
          onClose={() => setOpen(false)}
          onPick={(at, place) => {
            setProblem(null);
            onPick(at, place);
            setOpen(false);
          }}
        />
      ) : null}
    </Card>
  );
}

/** The pin over the middle of a map. Its tip, not its middle, points at the place. */
function CentrePin({ size = 44 }: { size?: number }) {
  return (
    <View pointerEvents="none" style={styles.centre}>
      <View style={{ marginBottom: size - 4 }}>
        <MapPin color={colors.surface} fill={colors.coralInk} size={size} />
      </View>
      <View style={styles.dot} />
    </View>
  );
}

/**
 * Full screen (M3): the pin stays in the middle and the map moves under it, or search an
 * address. The sheet at the bottom always says which address the pin stands on.
 */
function PlaceModal({
  start,
  startAddress,
  onClose,
  onPick,
}: {
  start: Coords | null;
  startAddress: string;
  onClose: () => void;
  onPick: (at: Coords, place?: Place) => void;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const google = useRef<React.ComponentRef<typeof MapView>>(null);
  const libreMap = useRef<MapScreenHandle>(null);
  const [libre] = useState(mapReady);
  const canPoint = libre || MAP_AVAILABLE;
  // Where the map opens. It must not follow `at`, or the map would fight the finger.
  const [first] = useState(start ?? BENGALURU);
  const [at, setAt] = useState<Coords | null>(start);
  /** The address of `at`; null while nobody has looked it up. */
  const [place, setPlace] = useState<Place | null>(null);
  const untouched = at === start;

  useEffect(() => {
    if (!at || place || untouched) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void addressAt(at, ctrl.signal).then((found) => {
        if (!ctrl.signal.aborted) setPlace(found);
      });
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort(); // the pin moved on: this answer is about the old place
    };
  }, [at, place, untouched]);

  function moved(to: Coords) {
    // The map also reports its opening, a zoom, and arriving where a search sent it.
    if (metresBetween(to, at ?? first) < SAME_PLACE_M) return;
    setPlace(null);
    setAt(to);
  }

  function found(hit: FoundAddress) {
    setAt(hit.at);
    setPlace({ area: hit.area, address: hit.address });
    if (libre) libreMap.current?.goTo(hit.at);
    else google.current?.animateToRegion(region(hit.at), 400);
  }

  function use() {
    if (!at) return;
    if (untouched) onClose(); // the same pin: keep what the form already knows
    else onPick(at, place ?? undefined);
  }

  const address = untouched ? startAddress : place?.address;
  const [name, rest] = splitAddress(address ?? "");

  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={styles.page}>
        <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("feed.closeDistance")} onPress={onClose} style={styles.close}>
              <X color={colors.ink} size={20} />
            </Pressable>
            <Text variant="title" style={styles.fill}>
              {canPoint ? t("place.choose") : t("place.search")}
            </Text>
          </View>
          <LocationSearch near={at ?? first} onPick={found} />
        </View>

        {canPoint ? (
          <View style={styles.fill}>
            {libre ? (
              <MapScreen ref={libreMap} start={first} zoom={STREET} onMoved={(v) => moved(v.center)} />
            ) : (
              <MapView
                ref={google}
                testID="place-map"
                style={styles.fill}
                initialRegion={region(first)}
                showsUserLocation
                rotateEnabled={false}
                pitchEnabled={false}
                onRegionChangeComplete={(r, details) => {
                  // Only a finger moves the pin; a search already set it exactly.
                  if (details?.isGesture !== false) moved({ lat: r.latitude, lng: r.longitude });
                }}
              />
            )}
            <CentrePin />
          </View>
        ) : (
          <View style={[styles.fill, styles.noMap]}>
            <Text variant="body" color="inkMuted">
              {t("place.noMap")}
            </Text>
            {at ? (
              <Button
                title={t("newJob.checkMaps")}
                variant="secondary"
                block
                onPress={() => openLink(mapsUrl(at.lat, at.lng, Platform.OS))}
              />
            ) : null}
          </View>
        )}

        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text variant="label" color="inkMuted">
            {t("place.picked")}
          </Text>
          <View style={styles.picked} accessibilityLiveRegion="polite">
            <View style={styles.pickedIcon}>
              <MapPin color={colors.tealInk} size={20} />
            </View>
            <View style={styles.fill}>
              <Text variant="bodyStrong" color={name ? "ink" : "inkMuted"} numberOfLines={1}>
                {!at
                  ? t("newJob.notPinned")
                  : name || (place || untouched ? `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}` : t("place.looking"))}
              </Text>
              <Text variant="caption" color="inkMuted" numberOfLines={2}>
                {place && !name ? t("place.noAddress") : rest || (canPoint ? t("place.drag") : t("place.searchHint"))}
              </Text>
            </View>
          </View>
          <Button title={t("place.use")} variant="accent" block disabled={!at} onPress={use} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.paper },
  preview: { height: 150, borderRadius: radii.card, overflow: "hidden", backgroundColor: colors.surfaceMuted },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  top: { zIndex: 2, gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm + 2 },
  close: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  centre: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  dot: {
    position: "absolute",
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
  },
  noMap: { padding: spacing.lg, gap: spacing.md },
  sheet: {
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  picked: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60 },
  pickedIcon: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
  },
});
