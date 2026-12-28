import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { nearestCity, searchCities, type City } from "../lib/cities";
import { locateOnce, positionIfAllowed } from "../lib/location";
import { spacing } from "../theme/tokens";
import { Button, Chip, Text, TextField } from "../ui";
import { type StringKey, useT } from "../i18n";

/**
 * Home city, anywhere in India: from the phone's location, or by searching. With `autoLocate`
 * (first sign-up) it looks once by itself when no city is set, but only if location is already
 * allowed: the phone's question opens from the button, next to the reason for it (step 6.1).
 * Typing always works, so saying no to location never blocks anyone.
 */
export function CityPicker({
  cities,
  value,
  onChange,
  autoLocate = false,
}: {
  cities: City[];
  value: string | null;
  onChange: (code: string) => void;
  autoLocate?: boolean;
}) {
  const { t } = useT();
  const [query, setQuery] = useState("");
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<StringKey | null>(null);
  // A city picked by hand while the phone is still looking must win.
  const request = useRef(0);

  const live = cities.filter((c) => c.is_live);
  const selected = live.find((c) => c.code === value);
  const found = searchCities(live, query).filter((c) => c.code !== value);

  const locate = useCallback(async (ask: boolean) => {
    const mine = ++request.current;
    setProblem(null);
    setLocating(true);
    const at = ask ? await locateOnce() : await positionIfAllowed();
    if (mine !== request.current) return;
    setLocating(false);
    if (!at) return; // not allowed yet: the button asks
    if (at === "denied") return setProblem("city.denied");
    if (at === "unavailable") return setProblem("city.unavailable");
    const city = nearestCity(cities, at);
    if (!city) return setProblem("city.noneNear");
    setQuery("");
    onChange(city.code);
  }, [cities, onChange]);

  const started = useRef(false);
  useEffect(() => {
    if (!autoLocate || value || started.current) return;
    started.current = true;
    void locate(false);
  }, [autoLocate, value, locate]);

  useEffect(
    () => () => {
      request.current += 1; // left the screen: ignore a late answer
    },
    [],
  );

  const pick = (code: string) => {
    request.current += 1;
    setLocating(false);
    setProblem(null);
    setQuery("");
    onChange(code);
  };

  return (
    <View style={styles.group}>
      <Text variant="label" color="inkMuted">
        {t("edit.homeCity")}
      </Text>
      {live.length === 0 ? (
        <Text variant="caption" color="coralInk">
          {t("edit.noCities")}
        </Text>
      ) : (
        <>
          {selected ? (
            <View style={styles.chips}>
              <Chip label={selected.name} selected onPress={() => undefined} />
            </View>
          ) : null}
          <Button
            title={t("city.useLocation")}
            variant="secondary"
            block
            loading={locating}
            onPress={() => void locate(true)}
          />
          <Text variant="caption" color="inkMuted">
            {t("city.why")}
          </Text>
          {problem ? (
            <Text variant="caption" color="coralInk" accessibilityRole="alert">
              {t(problem)}
            </Text>
          ) : null}
          <TextField
            label={t("city.search")}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            hint={t("city.hint")}
          />
          <View style={styles.chips}>
            {found.map((c) => (
              <Chip
                key={c.code}
                label={c.state ? `${c.name}, ${c.state}` : c.name}
                selected={false}
                onPress={() => pick(c.code)}
              />
            ))}
          </View>
          {query.trim().length >= 2 && searchCities(live, query).length === 0 ? (
            <Text variant="caption" color="inkMuted">
              {t("city.noMatch")}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
