import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { colors, fonts, radii, spacing } from "../theme/tokens";
import { Text } from "../ui";

/**
 * Bottom navigation as a floating navy dock (Visual system v2, step V2, 11 Dec 2026):
 * rounded navy bar inset from the screen edges, the active tab filled amber with navy text,
 * inactive tabs light grey-blue, unread counts as amber badges.
 *
 * Behaves like the stock tab bar: it emits `tabPress` first (so a screen's listener can
 * cancel it, as the client's "Post a gig" tab does to open /jobs/new on the stack) and only
 * then switches tabs. Hidden tabs (`href: null` -> `options.hidden`) are not drawn.
 */
export function FloatingDock({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const visible = state.routes
    .map((route, index) => ({ route, index, options: descriptors[route.key].options }))
    .filter((r) => !r.options.hidden);

  return (
    <View style={[styles.outer, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.xs }]}>
      <View role="tablist" style={styles.dock}>
        {visible.map(({ route, index, options }) => {
          const focused = index === state.index;
          const label = typeof options.tabBarLabel === "string" ? options.tabBarLabel : (options.title ?? route.name);
          const badge = options.tabBarBadge;
          const color = focused ? colors.navy : colors.onDarkMuted;

          const onPress = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          const onLongPress = () => emitter.emit({ type: "tabLongPress", target: route.key });

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={
                options.tabBarAccessibilityLabel ?? (badge != null ? `${label}, ${badge}` : label)
              }
              testID={options.tabBarButtonTestID ?? `tab-${route.name}`}
              onPress={onPress}
              onLongPress={onLongPress}
              style={({ pressed }) => [styles.item, focused && styles.itemActive, pressed && !focused && styles.pressed]}
            >
              <View>
                {options.tabBarIcon?.({ focused, color, size: 22 })}
                {badge != null ? (
                  <View style={styles.badge} testID={`tab-badge-${route.name}`}>
                    <Text style={styles.badgeText} color="navy">
                      {String(badge)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={[styles.label, focused && styles.labelActive]}
                color={focused ? "navy" : "onDarkMuted"}
                maxFontSizeMultiplier={1.3}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Page colour behind the dock, so it reads as floating over the screen.
  outer: { backgroundColor: colors.paper, paddingHorizontal: spacing.md - 2, paddingTop: spacing.xs },
  dock: {
    flexDirection: "row",
    gap: spacing.xs,
    padding: 6,
    backgroundColor: colors.navy,
    borderRadius: 26,
    shadowColor: colors.navy,
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 12 },
    elevation: 10,
  },
  item: {
    flex: 1,
    minHeight: 56,
    borderRadius: radii.lg,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 2,
  },
  itemActive: { backgroundColor: colors.amber },
  pressed: { backgroundColor: colors.dockPressed },
  label: { fontFamily: fonts.sansSemi, fontSize: 11, lineHeight: 14 },
  labelActive: { fontFamily: fonts.sansBold },
  badge: {
    position: "absolute",
    top: -5,
    right: -10,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.amber,
    borderWidth: 2,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontFamily: fonts.sansBold, fontSize: 10, lineHeight: 12 },
});
