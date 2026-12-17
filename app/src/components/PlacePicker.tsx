import React, { useRef, useState } from "react";
import { Linking, Modal, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "../i18n";
import { findAddress, preciseFix, type Coords } from "../lib/location";
import { mapsUrl } from "../lib/maps";
import { MAP_AVAILABLE } from "../lib/mapSupport";
import { colors, radii, shadows, spacing, touch, type } from "../theme/tokens";
import { Button, Card, Text } from "../ui";
import { MapPin, Search, X } from "../ui/icons";

/** About 400 m across: streets and buildings are readable. */
const ZOOM = { latitudeDelta: 0.004, longitudeDelta: 0.004 };
const region = (c: Coords) => ({ latitude: c.lat, longitude: c.lng, ...ZOOM });

/**
 * Where the gig is (17 Dec 2026): a small map with the pin and the address it stands on.
 * The pin starts at the phone; "Choose on map" moves it anywhere, so a gig can be posted
 * from home for another place.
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
  onPick: (at: Coords) => void;
  error?: string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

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
      {pin && MAP_AVAILABLE ? (
        // A picture, not a second map to drag; the button below opens the real one.
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.preview}>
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
        <Button title={MAP_AVAILABLE ? t("place.choose") : t("place.search")} variant="secondary" grow onPress={() => setOpen(true)} />
        <Button title={t("place.here")} variant="ghost" grow loading={locating} onPress={() => void here()} />
      </View>
      {open ? (
        <PlaceModal
          start={pin}
          onClose={() => setOpen(false)}
          onPick={(at) => {
            setProblem(null);
            onPick(at);
            setOpen(false);
          }}
        />
      ) : null}
    </Card>
  );
}

/** Full screen: the pin stays in the middle and the map moves under it, or search an address. */
function PlaceModal({ start, onClose, onPick }: { start: Coords | null; onClose: () => void; onPick: (at: Coords) => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const map = useRef<React.ComponentRef<typeof MapView>>(null);
  const [at, setAt] = useState<Coords | null>(start);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notFound, setNotFound] = useState(false);
  // Where the map opens. It must not follow `at`, or the map would fight the finger.
  const [first] = useState(() => region(start ?? { lat: 12.9716, lng: 77.5946 }));

  async function search() {
    const text = query.trim();
    if (!text || busy) return;
    setBusy(true);
    setNotFound(false);
    const found = await findAddress(text);
    setBusy(false);
    if (!found) return setNotFound(true);
    setAt(found);
    map.current?.animateToRegion(region(found), 400);
  }

  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={styles.page}>
        <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("feed.closeDistance")} onPress={onClose} style={styles.close}>
              <X color={colors.ink} size={20} />
            </Pressable>
            <Text variant="title" style={styles.fill}>
              {MAP_AVAILABLE ? t("place.choose") : t("place.search")}
            </Text>
          </View>
          <View style={styles.search}>
            <TextInput
              accessibilityLabel={t("place.search")}
              placeholder={t("place.searchHint")}
              placeholderTextColor={colors.inkMuted}
              maxFontSizeMultiplier={2}
              autoCorrect={false}
              returnKeyType="search"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void search()}
              style={styles.input}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("place.find")}
              disabled={busy}
              onPress={() => void search()}
              style={styles.find}
            >
              <Search color={colors.ink} size={20} />
            </Pressable>
          </View>
          {notFound ? (
            <Text variant="caption" color="coralInk" role="alert">
              {t("place.notFound")}
            </Text>
          ) : null}
        </View>

        {MAP_AVAILABLE ? (
          <View style={styles.fill}>
            <MapView
              ref={map}
              testID="place-map"
              style={styles.fill}
              initialRegion={first}
              showsUserLocation
              rotateEnabled={false}
              pitchEnabled={false}
              onRegionChangeComplete={(r, details) => {
                // Only a finger moves the pin; a search already set it exactly.
                if (details?.isGesture !== false) setAt({ lat: r.latitude, lng: r.longitude });
              }}
            />
            <View pointerEvents="none" style={styles.centre}>
              {/* The tip of the pin, not its middle, points at the place. */}
              <View style={styles.tip}>
                <MapPin color={colors.surface} fill={colors.coralInk} size={44} />
              </View>
            </View>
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
                onPress={() => void Linking.openURL(mapsUrl(at.lat, at.lng, Platform.OS))}
              />
            ) : null}
          </View>
        )}

        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.md }]}>
          {MAP_AVAILABLE ? (
            <Text variant="caption" color="inkMuted">
              {t("place.drag")}
            </Text>
          ) : null}
          <Button title={t("place.use")} variant="accent" block disabled={!at} loading={busy} onPress={() => at && onPick(at)} />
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
  top: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm + 2 },
  close: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.xl,
  },
  input: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
  find: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
  centre: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  tip: { marginBottom: 40 },
  noMap: { padding: spacing.lg, gap: spacing.md },
  bottom: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm + 2, backgroundColor: colors.surface },
});
