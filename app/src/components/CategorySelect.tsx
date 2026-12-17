import React, { useState } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import type { Category } from "../api/queries";
import { searchCategories } from "../lib/categories";
import { colors, radii, shadows, spacing, touch, type } from "../theme/tokens";
import { Text } from "../ui";
import { ChevronDown, CircleCheck, Search } from "../ui/icons";
import { useT } from "../i18n";
import { CategoryIcon } from "./CategoryIcon";

export interface CategorySelectProps {
  categories: Category[];
  /** Codes already picked: one for a gig or the feed, several for skills. */
  selected: string[];
  onPick: (code: string) => void;
  /** Skills: the list stays open after a pick, and the box never shows one name. */
  multiple?: boolean;
  error?: string;
}

/**
 * The category box of every form (17 Dec 2026): type to search, or open the list with the
 * arrow. It replaces 21 chips on post a gig, the profile step and edit profile.
 * The list opens inside the page, not in a pop-up, so the keyboard and the list work together.
 */
export function CategorySelect({ categories, selected, onPick, multiple = false, error }: CategorySelectProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const current = multiple ? undefined : categories.find((c) => c.code === selected[0]);
  const found = searchCategories(categories, query);
  // Nothing matches what was typed: offer "Other" instead of a dead end.
  const rows = found.length > 0 ? found : categories.filter((c) => c.code === "other");

  function close() {
    setOpen(false);
    setQuery("");
    Keyboard.dismiss(); // also takes the cursor out of the box
  }

  function pick(code: string) {
    onPick(code);
    if (multiple) setQuery("");
    else close();
  }

  return (
    <View style={styles.wrap}>
      <View style={[styles.box, open && styles.boxOpen, error ? styles.boxError : null]}>
        {current && !open ? <CategoryIcon code={current.code} size="sm" /> : <Search color={colors.inkMuted} size={20} />}
        <TextInput
          accessibilityLabel={t("cat.search")}
          placeholder={t("cat.search")}
          placeholderTextColor={colors.inkMuted}
          maxFontSizeMultiplier={2}
          autoCorrect={false}
          returnKeyType="done"
          value={open ? query : (current?.name ?? "")}
          onFocus={() => setOpen(true)}
          onChangeText={(text) => {
            setOpen(true);
            setQuery(text);
          }}
          // "Done" on the keyboard takes the answer when only one category is left.
          onSubmitEditing={() => {
            if (query.trim() && found.length === 1) pick(found[0].code);
          }}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={open ? t("cat.closeList") : t("cat.openList")}
          onPress={() => (open ? close() : setOpen(true))}
          style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
        >
          <View style={open ? styles.flipped : null}>
            <ChevronDown color={colors.ink} size={20} />
          </View>
        </Pressable>
      </View>

      {open ? (
        <CategoryList
          categories={rows}
          selected={selected}
          onPick={pick}
          note={found.length === 0 ? t("cat.none", { q: query.trim() }) : undefined}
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

/** The categories with a tick on the picked ones. Scrolls inside itself when it is long. */
export function CategoryList({
  categories,
  selected,
  onPick,
  onAll,
  note,
}: Pick<CategorySelectProps, "categories" | "selected" | "onPick"> & { /** First row "All categories" (the feed's filter). */ onAll?: () => void; note?: string }) {
  const { t } = useT();
  return (
    <View style={styles.list}>
      <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.scroll}>
        {onAll ? <Row label={t("cat.all")} selected={selected.length === 0} onPress={onAll} /> : null}
        {note ? (
          <Text variant="caption" color="inkMuted" accessibilityLiveRegion="polite" style={styles.none}>
            {note}
          </Text>
        ) : null}
        {categories.map((c) => (
          <Row key={c.code} label={c.name} code={c.code} selected={selected.includes(c.code)} onPress={() => onPick(c.code)} />
        ))}
      </ScrollView>
    </View>
  );
}

function Row({ label, code, selected, onPress }: { label: string; code?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && styles.pressed]}
    >
      {code ? <CategoryIcon code={code} size="sm" /> : null}
      <Text variant={selected ? "bodyStrong" : "body"} style={styles.rowText}>
        {label}
      </Text>
      {selected ? <CircleCheck color={colors.amberInk} size={20} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight + 4,
    paddingLeft: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.xl,
  },
  boxOpen: { borderColor: colors.teal },
  boxError: { borderColor: colors.coralInk },
  input: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
  arrow: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  flipped: { transform: [{ rotate: "180deg" }] },
  pressed: { backgroundColor: colors.surfaceMuted },
  list: { backgroundColor: colors.surface, borderRadius: radii.card, overflow: "hidden", ...shadows.card },
  scroll: { maxHeight: 280 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: touch.minHeight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  rowOn: { backgroundColor: colors.amberSoft },
  rowText: { flex: 1, textTransform: "capitalize" },
  none: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
