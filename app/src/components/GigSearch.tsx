import React from "react";
import { Keyboard, Pressable, StyleSheet, TextInput, View } from "react-native";
import { colors, fonts, radii, shadows, spacing, touch, type } from "../theme/tokens";
import { Search, SlidersHorizontal, X } from "../ui/icons";
import { useT } from "../i18n";
import { Text } from "../ui";

const BOX = touch.minHeight + 2;

/**
 * Find work's one search bar. Typing searches every gig nearby (title, details, area, category
 * name); the round button opens Filters and carries the number of filters that are on.
 */
export function GigSearch({
  text,
  onText,
  filters,
  onFilters,
}: {
  text: string;
  onText: (text: string) => void;
  filters: number;
  onFilters: () => void;
}) {
  const { t } = useT();
  return (
    <View style={styles.row}>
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
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={filters > 0 ? t("filters.openOn", { n: filters }) : t("filters.open")}
        onPress={() => {
          Keyboard.dismiss();
          onFilters();
        }}
        style={({ pressed }) => [styles.filter, pressed && styles.pressed]}
      >
        <SlidersHorizontal color={colors.ink} size={20} />
        {filters > 0 ? (
          <View style={styles.count}>
            <Text maxFontSizeMultiplier={1} style={styles.countText}>
              {filters}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: spacing.sm },
  filter: {
    width: BOX,
    height: BOX,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  count: {
    position: "absolute",
    top: 5,
    right: 5,
    minWidth: 17,
    height: 17,
    borderRadius: radii.pill,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: { fontFamily: fonts.sansBold, fontSize: 10, lineHeight: 14, color: colors.onPrimary },
  box: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: BOX,
    paddingLeft: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    ...shadows.card,
  },
  input: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
  tool: {
    width: touch.minHeight,
    height: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
});
