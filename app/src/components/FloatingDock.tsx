import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { colors, fonts, radii, spacing } from "../theme/tokens";
import { Text } from "../ui";

/**
 * Bottom navigation as a floating white bar (Visual system v3): inset from the screen edges,
 * the active tab's icon on a soft peach pill with a bold label, unread counts as red badges.
 *
 * Behaves like the stock tab bar: it emits `tabPress` first (so a screen's listener can
 * react first, as Find work / Need help do to pick the side, or cancel it) and only then
 * switches tabs. A tab hidden with `href: null` is not drawn: Expo Router turns that into
 * `tabBarItemStyle.display = "none"`, not into a `hidden` option (that mix-up once drew every tab).
 */
export function FloatingDock({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const visible = state.routes
    .map((route, index) => ({ route, index, options: descriptors[route.key].options }))
    .filter((r) => StyleSheet.flatten(r.options.tabBarItemStyle)?.display !== "none");

  return (
    <View style={[styles.outer, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.xs }]}>
      <View role="tablist" style={styles.dock}>
        {visible.map(({ route, index, options }) => {
          const focused = index === state.index;
          const label = typeof options.tabBarLabel === "string" ? options.tabBarLabel : (options.title ?? route.name);
          const badge = options.tabBarBadge;
          const color = focused ? colors.amberInk : colors.inkMuted;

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
              style={({ pressed }) => [styles.item, pressed && !focused && styles.pressed]}
            >
              {/* New key on focus: Android can drop the rounded corners when only the colour changes. */}
              <View key={focused ? "on" : "off"} style={[styles.icon, focused && styles.iconActive]}>
                {options.tabBarIcon?.({ focused, color, size: 22 })}
                {badge != null ? (
                  <View style={styles.badge} testID={`tab-badge-${route.name}`}>
                    <Text style={styles.badgeText} color="onDark">
                      {String(badge)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={[styles.label, focused && styles.labelActive]}
                color={focused ? "amberInk" : "inkMuted"}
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
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    shadowColor: colors.navy,
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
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
  icon: { width: 56, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  iconActive: { backgroundColor: colors.amberSoft },
  pressed: { backgroundColor: colors.surfaceMuted },
  label: { fontFamily: fonts.sansSemi, fontSize: 11, lineHeight: 14 },
  labelActive: { fontFamily: fonts.sansBold },
  badge: {
    position: "absolute",
    top: -3,
    right: 2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.coralInk,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontFamily: fonts.sansBold, fontSize: 10, lineHeight: 12 },
});
