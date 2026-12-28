import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { colors, fonts, radii, shadows, spacing } from "../theme/tokens";
import { Text } from "../ui";

export interface DockAction {
  label: string;
  /** The full sentence for screen readers. */
  accessibilityLabel: string;
  icon: React.ReactNode;
  /** The page it opens is the one on screen, so no tab is marked. */
  selected?: boolean;
  onPress: () => void;
}

const CIRCLE = 62;
const RISE = 30; // how far the round button stands above the bar
const LABEL_BOTTOM = 10; // the bar's padding, plus the room under a tab's label: all labels on one line

/**
 * Bottom navigation as a floating white bar (Visual system v3): inset from the screen edges,
 * the active tab's icon on a soft peach pill with a bold label, unread counts as red badges.
 *
 * Behaves like the stock tab bar: it emits `tabPress` first (so a screen's listener can
 * react first, or cancel it) and only then switches tabs. A tab hidden with `href: null` is not drawn: Expo Router turns that into
 * `tabBarItemStyle.display = "none"`, not into a `hidden` option (that mix-up once drew every tab).
 *
 * `action` (redesign step 3) is the raised round button in the middle: Nearby or Post. It is a
 * button, not a tab. The last two tabs (Chat, Profile) sit right of it, the rest left, so it stays
 * in the middle whatever their number.
 */
export function FloatingDock({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
  action,
}: BottomTabBarProps & { action?: DockAction }) {
  const visible = state.routes
    .map((route, index) => ({ route, index, options: descriptors[route.key].options }))
    .filter((r) => StyleSheet.flatten(r.options.tabBarItemStyle)?.display !== "none");

  const bottom = Math.max(insets.bottom, spacing.sm) + spacing.xs;
  const split = visible.length - 2;

  const tab = ({ route, index, options }: (typeof visible)[number]) => {
    const current = index === state.index;
    const focused = current && !action?.selected;
    const label = typeof options.tabBarLabel === "string" ? options.tabBarLabel : (options.title ?? route.name);
    const badge = options.tabBarBadge;
    const color = focused ? colors.amberInk : colors.inkMuted;

    const onPress = () => {
      const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
      if (!current && !event.defaultPrevented) navigateToTab(route.key);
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
  };

  return (
    <View style={[styles.outer, { paddingBottom: bottom }, action && styles.outerRaised]}>
      <View role="tablist" style={styles.dock}>
        {action ? (
          <>
            <View testID="dock-left" style={styles.side}>{visible.slice(0, split).map(tab)}</View>
            <View style={styles.middle} />
            <View style={styles.side}>{visible.slice(split).map(tab)}</View>
          </>
        ) : (
          visible.map(tab)
        )}
      </View>
      {action ? (
        // Outside the bar on purpose: Android ignores touches on a child that sticks out of its parent.
        // The row lets touches beside the button through to the tabs.
        <View testID="dock-action-row" pointerEvents="box-none" style={[styles.actionRow, { bottom: bottom + LABEL_BOTTOM }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel}
            accessibilityState={{ selected: !!action.selected }}
            testID="dock-action"
            onPress={action.onPress}
            style={styles.action}
          >
            {({ pressed }) => (
              <>
                <View style={styles.hump}>
                  <View style={styles.humpRound} />
                </View>
                <View style={[styles.circle, pressed && styles.circlePressed]}>{action.icon}</View>
                <Text
                  numberOfLines={1}
                  style={styles.labelActive}
                  color={action.selected ? "amberInk" : "ink"}
                  maxFontSizeMultiplier={1.3}
                >
                  {action.label}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Page colour behind the dock, so it reads as floating over the screen.
  outer: { backgroundColor: colors.paper, paddingHorizontal: spacing.md - 2, paddingTop: spacing.xs },
  outerRaised: { paddingTop: RISE + spacing.xs },
  side: { flex: 1, flexDirection: "row", gap: spacing.xxs },
  middle: { width: CIRCLE + spacing.md },
  // Edge to edge and centred. Not `left: "50%"`: React Native takes that of the width without the
  // side padding, which put the button 12 px left of the middle.
  actionRow: {
    position: "absolute",
    top: spacing.xs,
    left: 0,
    right: 0,
    alignItems: "center",
    // Above the bar (8), or Android draws the bar over it.
    elevation: 9,
    zIndex: 1,
  },
  action: { flex: 1, width: CIRCLE + spacing.md, alignItems: "center", justifyContent: "space-between" },
  // The bar swells up around the button: the part of a white disc that stands above the bar.
  hump: { position: "absolute", top: 4, width: 92, height: RISE - 4, overflow: "hidden" },
  humpRound: { width: 92, height: 92, borderRadius: 46, backgroundColor: colors.surface },
  circle: {
    width: CIRCLE,
    height: CIRCLE,
    borderRadius: CIRCLE / 2,
    borderWidth: 5,
    borderColor: colors.surface,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.accent,
  },
  circlePressed: { backgroundColor: colors.amberInk },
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
  icon: { width: 56, maxWidth: "100%", height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  iconActive: { backgroundColor: colors.amberSoft },
  pressed: { backgroundColor: colors.surfaceMuted },
  label: { fontFamily: fonts.sansSemi, fontSize: 11, lineHeight: 14 },
  labelActive: { fontFamily: fonts.sansBold, fontSize: 11, lineHeight: 14 },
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
