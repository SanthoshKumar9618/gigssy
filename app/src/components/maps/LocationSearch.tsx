import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { friendlyMessage, isApiError } from "../../api/client";
import { useT } from "../../i18n";
import { MIN_SEARCH, searchAddresses, type FoundAddress } from "../../lib/addresses";
import type { Coords } from "../../lib/location";
import { colors, radii, shadows, spacing, touch, type } from "../../theme/tokens";
import { Text } from "../../ui";
import { MapPin, Search, X } from "../../ui/icons";

/** People pause this long between words, not between letters. */
export const TYPING_PAUSE_MS = 400;

type State =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "done"; items: FoundAddress[] }
  | { status: "failed"; message: string };

/** "Indiranagar, Bengaluru, Karnataka" -> the name in bold, the rest small under it. */
export function splitAddress(address: string): [string, string] {
  const cut = address.indexOf(", ");
  return cut < 0 ? [address, ""] : [address.slice(0, cut), address.slice(cut + 2)];
}

/**
 * The search box and the list under it (M3). It asks after a pause in typing and cancels the
 * search before, so a slow old answer can never replace a newer one.
 */
export function LocationSearch({ near, onPick }: { near: Coords | null; onPick: (found: FoundAddress) => void }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const running = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function stop() {
    clearTimeout(timer.current);
    running.current?.abort();
    running.current = null;
  }
  useEffect(() => stop, []);

  async function search(q: string) {
    stop();
    const mine = new AbortController();
    running.current = mine;
    try {
      const items = await searchAddresses(q, near, mine.signal);
      if (!mine.signal.aborted) setState({ status: "done", items });
    } catch (err) {
      if (mine.signal.aborted || isApiError(err, "CANCELLED")) return;
      setState({ status: "failed", message: friendlyMessage(err) });
    }
  }

  function change(next: string) {
    setText(next);
    stop();
    if (next.trim().length < MIN_SEARCH) return setState({ status: "idle" });
    setState({ status: "searching" }); // from the first letter, so the box never looks dead
    timer.current = setTimeout(() => void search(next), TYPING_PAUSE_MS);
  }

  function pick(found: FoundAddress) {
    stop();
    Keyboard.dismiss();
    setText(splitAddress(found.address)[0]);
    setState({ status: "idle" });
    onPick(found);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.box}>
        <Search color={colors.inkMuted} size={20} />
        <TextInput
          accessibilityLabel={t("place.search")}
          placeholder={t("place.searchHint")}
          placeholderTextColor={colors.inkMuted}
          maxFontSizeMultiplier={2}
          maxLength={120}
          autoCorrect={false}
          returnKeyType="search"
          value={text}
          onChangeText={change}
          onSubmitEditing={() => {
            if (text.trim().length < MIN_SEARCH) return;
            setState({ status: "searching" });
            void search(text);
          }}
          style={styles.input}
        />
        {state.status === "searching" ? <ActivityIndicator color={colors.teal} accessibilityLabel={t("place.searching")} /> : null}
        {text ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("place.clear")} onPress={() => change("")} style={styles.clear}>
            <X color={colors.inkMuted} size={18} />
          </Pressable>
        ) : null}
      </View>

      {state.status === "done" && state.items.length > 0 ? (
        <View style={styles.list}>
          <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
            {state.items.map((found, i) => {
              const [name, rest] = splitAddress(found.address);
              return (
                <Pressable
                  key={`${found.at.lat},${found.at.lng},${found.address}`}
                  accessibilityRole="button"
                  accessibilityLabel={found.address}
                  onPress={() => pick(found)}
                  style={({ pressed }) => [styles.item, i > 0 && styles.line, pressed && styles.pressed]}
                >
                  <View style={styles.itemIcon}>
                    <MapPin color={colors.tealInk} size={18} />
                  </View>
                  <View style={styles.flex}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {name}
                    </Text>
                    {rest ? (
                      <Text variant="caption" color="inkMuted" numberOfLines={2}>
                        {rest}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {/* The licence of the address data asks for this line. */}
            <Text variant="caption" color="inkMuted" style={styles.credit}>
              © OpenStreetMap contributors
            </Text>
          </ScrollView>
        </View>
      ) : null}
      {state.status === "failed" || (state.status === "done" && state.items.length === 0) ? (
        <View style={[styles.list, styles.message]} role="alert">
          <Text variant="body">{state.status === "failed" ? state.message : t("place.notFound")}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { zIndex: 2 }, // the list hangs over the map
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.xl,
  },
  input: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
  clear: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
  list: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    marginTop: spacing.sm,
    maxHeight: 340,
    overflow: "hidden",
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    ...shadows.card,
    elevation: 8, // above the map's own buttons on Android
  },
  message: { padding: spacing.lg },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 60,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  line: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { backgroundColor: colors.surfaceMuted },
  itemIcon: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
  },
  credit: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
