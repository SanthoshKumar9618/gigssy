import React from "react";
import { StyleSheet, View } from "react-native";
import { categoryColors, type CategoryCode, radii } from "../theme/tokens";
import {
  Book,
  Briefcase,
  Camera,
  Car,
  ChefHat,
  LayoutGrid,
  Megaphone,
  Mic,
  Monitor,
  Package,
  PartyPopper,
  PawPrint,
  Shield,
  Sparkles,
  Sprout,
  Store,
  Truck,
  Utensils,
  Warehouse,
  Waves,
  Wrench,
} from "../ui/icons";

type IconComponent = typeof Mic;

const ICONS: Record<CategoryCode, IconComponent> = {
  event_staff: Mic,
  delivery: Truck,
  tuition: Book,
  dog_walking: PawPrint,
  driving: Car,
  senior_tech: Monitor,
  catering: Utensils,
  lifeguard: Waves,
  security_guard: Shield,
  house_cleaning: Sparkles,
  home_cook: ChefHat,
  movers_helper: Package,
  warehouse: Warehouse,
  promoter: Megaphone,
  retail_staff: Store,
  office_help: Briefcase,
  photo_video: Camera,
  decoration: PartyPopper,
  handyman: Wrench,
  gardening: Sprout,
  other: LayoutGrid,
};

/** A category the app doesn't know yet (added on the server later) looks like "Other". */
export function categoryStyle(code: string): { code: CategoryCode; bg: string; fg: string } {
  const known = (code in categoryColors ? code : "other") as CategoryCode;
  return { code: known, ...categoryColors[known] };
}

const SIZES = { sm: { box: 24, icon: 14, radius: radii.sm - 1 }, md: { box: 32, icon: 18, radius: radii.sm + 2 }, lg: { box: 52, icon: 26, radius: radii.button } };

/**
 * Coloured tile with the category's icon (Visual system v2, step V3). Decorative: the
 * category name is always written next to it, so screen readers skip the tile.
 */
export function CategoryIcon({ code, size = "md" }: { code: string; size?: keyof typeof SIZES }) {
  const c = categoryStyle(code);
  const s = SIZES[size];
  const Icon = ICONS[c.code];
  return (
    <View
      testID={`category-icon-${c.code}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.tile, { width: s.box, height: s.box, borderRadius: s.radius, backgroundColor: c.bg }]}
    >
      <Icon color={c.fg} size={s.icon} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center" },
});
