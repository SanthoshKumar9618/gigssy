import React, { useState } from "react";
import { Keyboard, Pressable, StyleSheet, TextInput, View } from "react-native";
import type { Category } from "../api/queries";
import { colors, radii, spacing, touch, type } from "../theme/tokens";
import { Chip } from "../ui";
import { ChevronDown, Search, X } from "../ui/icons";
import { useT } from "../i18n";
import { CategoryList } from "./CategorySelect";

/**
 * Find work's one search bar (17 Dec 2026). Typing searches every gig nearby (title, details,
 * area, category name); the arrow opens the category list. A picked category shows as a chip
 * under the bar, so words and category can be used together and each is removed by itself.
 */
export function GigSearch({
  text,
  onText,
  categories,
  category,
  onCategory,
}: {
  text: string;
  onText: (text: string) => void;
  categories: Category[];
  category: string | null;
  onCategory: (code: string | null) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const picked = categories.find((c) => c.code === category);

  function choose(code: string | null) {
    onCategory(code);
    setOpen(false);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.box}>
        <Search color={colors.inkMuted} size={20} />
        <TextInput
          accessibilityLabel={t("feed.search")}
          placeholder={t("feed.search")}
          placeholderTextColor={colors.inkMuted}
          maxFontSizeMultiplier={2}
          maxLength={80} // the API's limit
          autoCorrect={false}
          returnKeyType="search"
          value={text}
          onFocus={() => setOpen(false)}
          onChangeText={onText}
          style={styles.input}
        />
        {text ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("feed.clearSearch")}
            onPress={() => onText("")}
            style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
          >
            <X color={colors.ink} size={18} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={open ? t("cat.closeList") : t("cat.openList")}
          onPress={() => {
            Keyboard.dismiss();
            setOpen(!open);
          }}
          style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
        >
          <View style={open ? styles.flipped : null}>
            <ChevronDown color={colors.ink} size={20} />
          </View>
        </Pressable>
      </View>
      {open ? (
        <CategoryList
          categories={categories}
          selected={category ? [category] : []}
          onPick={choose}
          onAll={() => choose(null)}
        />
      ) : picked ? (
        <View style={styles.chips}>
          <Chip
            label={`${picked.name}  ×`}
            accessibilityLabel={t("cat.remove", { name: picked.name })}
            selected
            onPress={() => choose(null)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: touch.minHeight + 4,
    paddingLeft: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.xl,
  },
  input: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
  tool: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  flipped: { transform: [{ rotate: "180deg" }] },
  pressed: { backgroundColor: colors.surfaceMuted },
  chips: { flexDirection: "row" },
});
