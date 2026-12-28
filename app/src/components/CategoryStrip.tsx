import React from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import type { Category } from "../api/queries";
import { useT } from "../i18n";
import { stripCategories } from "../lib/categories";
import { fonts, spacing } from "../theme/tokens";
import { Text } from "../ui";
import { CategoryIcon } from "./CategoryIcon";

/**
 * One row of category tiles over the gigs (redesign step 4.2): All, the person's own kinds of
 * work, then the first others. A tap picks one; several at once are picked in Filters.
 */
export function CategoryStrip({
  categories,
  skills,
  selected,
  onSelect,
}: {
  categories: Category[];
  skills: string[];
  selected: string[];
  onSelect: (code: string | null) => void;
}) {
  const { t } = useT();
  if (categories.length === 0) return null; // not loaded: a lone "All" filters nothing
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.strip}
      contentContainerStyle={styles.row}
    >
      <Tile label={t("cat.allShort")} spoken={t("cat.all")} code="other" active={selected.length === 0} onPress={() => onSelect(null)} />
      {stripCategories(categories, skills, selected).map((c) => (
        <Tile
          key={c.code}
          label={c.name}
          code={c.code}
          active={selected.includes(c.code)}
          onPress={() => onSelect(selected.length === 1 && selected[0] === c.code ? null : c.code)}
        />
      ))}
    </ScrollView>
  );
}

function Tile({ label, spoken, code, active, onPress }: { label: string; spoken?: string; code: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={spoken ?? label}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
    >
      <CategoryIcon code={code} size="xl" active={active} />
      <Text numberOfLines={2} maxFontSizeMultiplier={1.3} style={[styles.label, active && styles.labelActive]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // To the screen edges, so a half tile shows that the row goes on.
  strip: { marginHorizontal: -spacing.md, flexGrow: 0 },
  row: { gap: spacing.xs, paddingHorizontal: spacing.md - spacing.xs },
  tile: { width: 72, alignItems: "center", gap: 6 },
  pressed: { opacity: 0.7 },
  label: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 15, textAlign: "center" },
  labelActive: { fontFamily: fonts.sansBold },
});
