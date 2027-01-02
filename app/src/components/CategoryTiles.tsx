import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Category } from "../api/queries";
import { useT } from "../i18n";
import { colors, fonts, shadows, spacing } from "../theme/tokens";
import { Text } from "../ui";
import { Search } from "../ui/icons";
import { CategoryIcon } from "./CategoryIcon";
import { CategorySelect } from "./CategorySelect";

/** Jobs people need at home, chosen by the owner (2 Jan 2027); a category that is closed on the server gives its place to the next one. */
const FIRST = ["house_cleaning", "home_cook", "handyman", "movers_helper", "delivery"];
const TILES = 6;

function firstTiles(categories: Category[]): Category[] {
  if (categories.length <= TILES) return categories;
  const chosen = FIRST.flatMap((code) => categories.find((c) => c.code === code) ?? []);
  const rest = categories.filter((c) => !FIRST.includes(c.code));
  return [...chosen, ...rest].slice(0, TILES - 1); // the last tile opens the full list
}

interface Props {
  categories: Category[];
  selected: string | null;
  onPick: (code: string) => void;
  error?: string;
  /** Show the full list at once: the person came by "All categories". */
  startOpen?: boolean;
}

/** The five common categories and "All categories". Post a gig and My gigs show the same ones. */
export function CategoryGrid({ categories, selected, listOpen, onPick, onAll }: { categories: Category[]; selected?: string | null; listOpen?: boolean; onPick: (code: string) => void; onAll: () => void }) {
  const { t } = useT();
  const tiles = firstTiles(categories);
  return (
    <View style={styles.grid}>
      {tiles.map((c) => (
        <Tile key={c.code} label={c.name} on={c.code === selected} onPress={() => onPick(c.code)}>
          <CategoryIcon code={c.code} size="lg" />
        </Tile>
      ))}
      {tiles.length < categories.length ? (
        <Tile label={t("cat.all")} expanded={listOpen} onPress={onAll}>
          <View style={styles.all}>
            <Search color={colors.ink} size={22} />
          </View>
        </Tile>
      ) : null}
    </View>
  );
}

/** Post a gig, step 1: common categories as tiles; "All categories" opens the searchable list. */
export function CategoryTiles({ categories, selected, onPick, error, startOpen = false }: Props) {
  const [listOpen, setListOpen] = useState(startOpen);
  // A category without a tile stays readable in the box under the tiles.
  const outside = !!selected && !firstTiles(categories).some((c) => c.code === selected);
  const pick = (code: string) => {
    setListOpen(false);
    onPick(code);
  };

  return (
    <View style={styles.wrap}>
      <CategoryGrid categories={categories} selected={selected} listOpen={listOpen} onPick={pick} onAll={() => setListOpen((v) => !v)} />
      {listOpen || outside ? (
        <CategorySelect
          key={listOpen ? "open" : "closed"}
          startOpen={listOpen}
          categories={categories}
          selected={selected ? [selected] : []}
          onPick={pick}
        />
      ) : null}
      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function Tile({
  label,
  on = false,
  expanded,
  onPress,
  children,
}: {
  label: string;
  on?: boolean;
  expanded?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? { selected: on } : { expanded }}
      onPress={onPress}
      style={[styles.tile, on && styles.tileOn]}
    >
      {children}
      <Text variant="caption" numberOfLines={2} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tile: {
    flexGrow: 1,
    flexBasis: "30%",
    maxWidth: "33%",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: spacing.sm + 2,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  tileOn: { borderColor: colors.amber },
  all: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceMuted },
  label: { textAlign: "center", textTransform: "capitalize", fontFamily: fonts.sansSemi },
});
