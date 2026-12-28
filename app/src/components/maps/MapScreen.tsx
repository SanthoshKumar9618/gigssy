import React, { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { CameraRef, MapRef, ViewState } from "@maplibre/maplibre-react-native";
import { MAP_STYLE_URL } from "../../config/env";
import { useT } from "../../i18n";
import { preciseFix, type Coords } from "../../lib/location";
import { mapKit, type MapKit } from "../../lib/mapKit";
import { colors, radii, shadows, spacing, touch } from "../../theme/tokens";
import { EmptyState, ErrorState, LoadingState, Text } from "../../ui";
import { MapControls } from "./MapControls";

/** Longer than a slow 4G start, shorter than people wait before giving up. */
export const MAP_PATIENCE_MS = 15_000;
const MIN_ZOOM = 4;
const MAX_ZOOM = 19;
/** Streets are readable: used when jumping to the phone's own position. */
const STREET_ZOOM = 15;

/** Room for the end markers, and for the credit line at the bottom. */
const FIT_PADDING = { top: 32, right: 32, bottom: 40, left: 32 };

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface MapView {
  center: Coords;
  zoom: number;
  /** What is on screen. */
  bounds: MapBounds;
  /** A finger moved it, not one of our buttons. */
  byHand: boolean;
}

export interface MapScreenHandle {
  /** Move to a point, close enough to read street names unless a zoom is given. */
  goTo: (at: Coords, zoom?: number) => void;
}

export interface MapScreenProps {
  ref?: Ref<MapScreenHandle>;
  /** A small picture of the place: no buttons, no dragging, one quiet line when it can't draw. */
  still?: boolean;
  /** Where the map opens. Later changes are ignored, or the map would fight the finger. */
  start: Coords;
  zoom?: number;
  /** Open on all of this area instead of `start` and `zoom`. */
  fit?: MapBounds;
  /** The phone's own dot from the start. Only where location is already allowed. */
  showMe?: boolean;
  /** After the map stops moving. */
  onMoved?: (view: MapView) => void;
  /** Once, when the map can be seen: what it shows before anyone moves it. */
  onReady?: (view: MapView) => void;
  /** MapLibre sources, layers and markers. */
  children?: React.ReactNode;
}

/**
 * Every Gigssy map (M2): MapLibre draws, the style URL (MapTiler, OpenStreetMap data) says what.
 * It always shows one of: the map, "loading", or a plain reason why there is no map.
 */
export function MapScreen(props: MapScreenProps) {
  const { t } = useT();
  const [attempt, setAttempt] = useState(0);
  const kit = mapKit();
  if (props.still && (!kit || !MAP_STYLE_URL)) return <QuietProblem text={t("map.unavailable")} />;
  if (!kit) return <EmptyState title={t("map.unavailable")} message={t("map.noNative")} />;
  if (!MAP_STYLE_URL) return <EmptyState title={t("map.unavailable")} message={t("map.notSetUp")} />;
  // A new key throws the old native map away, so "Try again" starts from nothing.
  return <LiveMap key={attempt} kit={kit} styleUrl={MAP_STYLE_URL} onRetry={() => setAttempt((n) => n + 1)} {...props} />;
}

function seen({ center, zoom, bounds }: ViewState, byHand: boolean): MapView {
  const [west, south, east, north] = bounds;
  return { center: { lng: center[0], lat: center[1] }, zoom, bounds: { west, south, east, north }, byHand };
}

function QuietProblem({ text }: { text: string }) {
  return (
    <View style={styles.quiet}>
      <Text variant="caption" color="inkMuted">
        {text}
      </Text>
    </View>
  );
}

function LiveMap({
  ref,
  still = false,
  kit,
  styleUrl,
  onRetry,
  start,
  zoom = 12,
  fit,
  showMe = false,
  onMoved,
  onReady,
  children,
}: MapScreenProps & { kit: MapKit; styleUrl: string; onRetry: () => void }) {
  const { t } = useT();
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const zoomNow = useRef(zoom);
  const [first] = useState(() =>
    fit
      ? { bounds: [fit.west, fit.south, fit.east, fit.north] as [number, number, number, number], padding: FIT_PADDING }
      : { center: [start.lng, start.lat] as [number, number], zoom },
  );
  const [loaded, setLoaded] = useState(false); // the style is here: streets may still be missing
  const [complete, setComplete] = useState(false); // every tile on screen is drawn
  const [failed, setFailed] = useState(false);
  const [late, setLate] = useState(false);
  const [locating, setLocating] = useState(false);
  const [found, setFound] = useState(false);
  const [gpsFailed, setGpsFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // MapLibre reports a missing style but says nothing about missing tiles, so watch the clock.
    const timer = setTimeout(() => setLate(true), MAP_PATIENCE_MS);
    return () => {
      alive.current = false;
      clearTimeout(timer);
    };
  }, []);

  function goTo(at: Coords, to = Math.max(zoomNow.current, STREET_ZOOM)) {
    camera.current?.easeTo({ center: [at.lng, at.lat], zoom: to });
  }
  useImperativeHandle(ref, () => ({ goTo }));

  async function locate() {
    setGpsFailed(false);
    setLocating(true);
    try {
      const at = await preciseFix();
      if (!alive.current) return;
      setFound(true);
      goTo(at);
    } catch {
      if (alive.current) setGpsFailed(true);
    } finally {
      if (alive.current) setLocating(false);
    }
  }

  function changeZoom(step: 1 | -1) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomNow.current + step));
    zoomNow.current = next; // two quick taps are two steps, even before the map has moved
    camera.current?.zoomTo(next, { duration: 250 });
  }

  if (failed || (late && !loaded)) {
    if (still) return <QuietProblem text={t("map.failedTitle")} />;
    return <ErrorState title={t("map.failedTitle")} message={t("map.failedBody")} onRetry={onRetry} />;
  }

  const { Camera, Map, UserLocation } = kit;
  return (
    <View style={styles.fill}>
      <Map
        ref={map}
        testID="map"
        style={styles.fill}
        mapStyle={styleUrl}
        // North stays up and the map stays flat: easier to read, and lighter on cheap phones.
        touchRotate={false}
        touchPitch={false}
        dragPan={!still}
        touchZoom={!still}
        doubleTapZoom={!still}
        doubleTapHoldZoom={!still}
        compass={false}
        logo={false}
        attribution={false}
        onDidFinishLoadingMap={() => {
          setLoaded(true);
          if (onReady) void map.current?.getViewState().then((v) => alive.current && onReady(seen(v, false)));
        }}
        onDidFinishRenderingMapFully={() => setComplete(true)}
        onDidFailLoadingMap={() => setFailed(true)}
        onRegionDidChange={({ nativeEvent: v }) => {
          zoomNow.current = v.zoom;
          onMoved?.(seen(v, v.userInteraction));
        }}
      >
        <Camera ref={camera} initialViewState={first} minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} />
        {/* Otherwise only after the person asked for it: before that there may be no location permission. */}
        {found || showMe ? <UserLocation /> : null}
        {children}
      </Map>

      {loaded ? (
        <>
          {still ? null : (
            <View style={styles.controls}>
              <MapControls onZoom={changeZoom} onLocate={() => void locate()} locating={locating} />
            </View>
          )}
          {/* The licence of the map data asks for this line on every map. */}
          <Pressable
            accessibilityRole="button"
            onPress={() => void map.current?.showAttribution()}
            hitSlop={spacing.md}
            style={styles.credit}
          >
            <Text variant="caption" color="inkMuted">
              © MapTiler © OpenStreetMap contributors
            </Text>
          </Pressable>
        </>
      ) : (
        <View style={styles.cover}>
          {still ? <ActivityIndicator color={colors.teal} /> : <LoadingState label={t("map.loading")} />}
        </View>
      )}

      {!still && (gpsFailed || (late && !complete)) ? (
        <View style={styles.notice} role="alert">
          <Text variant="caption" style={styles.noticeText}>
            {gpsFailed ? t("nset.gpsFailed") : t("map.partial")}
          </Text>
          {gpsFailed ? null : (
            <Pressable accessibilityRole="button" onPress={onRetry} style={styles.noticeAction}>
              <Text variant="bodyStrong" color="tealInk">
                {t("common.tryAgain")}
              </Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: { ...StyleSheet.absoluteFill, justifyContent: "center", backgroundColor: colors.paper },
  quiet: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.md },
  controls: { position: "absolute", right: spacing.md, bottom: spacing.xxl },
  credit: {
    position: "absolute",
    left: spacing.sm,
    bottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
  },
  notice: {
    position: "absolute",
    top: spacing.md,
    left: spacing.md,
    right: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: touch.minHeight,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  noticeText: { flex: 1 },
  noticeAction: { minHeight: touch.minHeight, justifyContent: "center" },
});
