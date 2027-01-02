/**
 * Gigssy mobile design tokens (doc 10): Ink, Paper, Amber, Teal, Coral.
 * `brand` and `brandOrange` are the logo's colours (final logo, 1 Jan 2027); use them only with the logo.
 *
 * Screens never hard-code a colour, size or font: they use these names, so a brand change
 * is one edit here. Components in src/ui/ are the only place that turns tokens into styles.
 */
import type { TextStyle } from "react-native";

export const colors = {
  // Visual system v3 (design canvas, applied 17 Dec 2026): warm page, white cards, no big dark
  // areas, one vivid terracotta for the action that moves a gig forward (22 Dec 2026; it was a
  // soft peach before). Only the logo has its own blue and orange. Contrast is checked in __tests__/visual-system.test.tsx (WCAG AA, 4.5:1).
  navy: "#0E1630", // shadows, and the place dot on the route map
  brand: "#003B99", // logo blue: also the splash and app icon background (app.json)
  brandOrange: "#FD930C", // logo orange: the tagline on dark
  ink: "#16213D", // text
  inkMuted: "#5A5F6E", // secondary text
  inkFaint: "#636878", // placeholders, quiet icons, input outlines
  paper: "#FAF7F0", // page background; cards sit on it in white
  cream: "#F7F4EB", // warm off-white
  surface: "#FFFFFF",
  surfaceMuted: "#F1EEE8", // pressed rows, skeleton shapes, empty meters
  neutralSoft: "#EEF0F5", // a status that is over or says nothing special (Declined, Closed)
  neutralInk: "#46506A", // text on neutralSoft
  track: "#ECE8E0", // behind a segmented control; a button that can't be pressed yet
  border: "#E9E5DD",
  borderStrong: "#D3CEC4",
  // The names stay "amber" (they mean "the action colour"); since 22 Dec 2026 the values are terracotta.
  amber: "#C2521D", // main button, selected chip, unread count
  onPrimary: "#FFFFFF", // text and icons on amber: 4.6:1
  amberDeep: "#C2521D", // thin lines that must show on white: progress, meters, selected outline
  amberSoft: "#FCEBE1",
  amberInk: "#A3461A", // text on amberSoft
  star: "#F1A93B", // rating stars
  reminder: "#7A4FD0", // own reminders in the calendar: the dot and the bell
  teal: "#0F766E", // verified, success; white text on it is 5.5:1
  online: "#16A34A", // the dot of somebody who has the app open; coral when not. Dots only, 3.3:1
  tealSoft: "#DDF5F0",
  tealInk: "#0B5B55", // 7.0:1 on tealSoft
  coral: "#E11D48", // icons and outlines only; text uses coralInk
  coralSoft: "#FFE8EC",
  coralBorder: "#F3B3C1", // outline of the danger button
  coralInk: "#B4123A", // urgent, danger, report: 6.8:1 on white
  onDark: "#FFFFFF",
  scrim: "rgba(22, 33, 61, 0.4)", // ink at 40%: behind bottom sheets
} as const;

/**
 * Colour-coded work (Visual system v2, step V3): each category has a soft tile and a dark
 * icon colour (7:1 or more). Keys are the `kernel.categories` codes; anything else uses `other`.
 */
export const categoryColors = {
  event_staff: { bg: "#EDE9FE", fg: "#5B21B6" },
  delivery: { bg: "#FFEDD5", fg: "#9A3412" },
  tuition: { bg: "#DBEAFE", fg: "#1E40AF" },
  dog_walking: { bg: "#DCFCE7", fg: "#166534" },
  driving: { bg: "#E0F2FE", fg: "#075985" },
  senior_tech: { bg: "#FCE7F3", fg: "#9D174D" },
  // 11 Dec 2026: 14 more pilot categories (migration 0015)
  catering: { bg: "#FEF3C7", fg: "#92400E" },
  lifeguard: { bg: "#CFFAFE", fg: "#155E75" },
  security_guard: { bg: "#E0E7FF", fg: "#3730A3" },
  house_cleaning: { bg: "#CCFBF1", fg: "#115E59" },
  home_cook: { bg: "#FFE4E6", fg: "#9F1239" },
  movers_helper: { bg: "#FFEDD5", fg: "#9A3412" },
  warehouse: { bg: "#E7E5E4", fg: "#44403C" },
  promoter: { bg: "#FAE8FF", fg: "#86198F" },
  retail_staff: { bg: "#ECFCCB", fg: "#3F6212" },
  office_help: { bg: "#E0F2FE", fg: "#075985" },
  photo_video: { bg: "#EDE9FE", fg: "#5B21B6" },
  decoration: { bg: "#FCE7F3", fg: "#9D174D" },
  handyman: { bg: "#F1F5F9", fg: "#334155" },
  gardening: { bg: "#DCFCE7", fg: "#166534" },
  other: { bg: "#EEF0F5", fg: "#3F4A5E" },
} as const;

export type CategoryCode = keyof typeof categoryColors;

/** Bars. `first` and `second` stand side by side: checked for colour blindness and 3:1 on white. */
export const chartColors = { quiet: "#F1C3A8", first: "#2F5DB3", second: "#14907F" } as const;

/** Behind initials, when there is no photo. The same name always gets the same pair. */
export const avatarColors = [
  { bg: "#E8E4FF", fg: "#3B2E8F" },
  { bg: colors.tealSoft, fg: colors.tealInk },
  { bg: colors.amberSoft, fg: colors.amberInk },
  { bg: "#DBEAFE", fg: "#1E40AF" },
] as const;

/** Peach to lilac, behind the logo on the home tabs and sign-in (src/ui/HeroGradient.tsx). */
export const heroGradient = [
  { offset: "0", color: "#FFE9DC" },
  { offset: "0.45", color: "#FFF5EE" },
  { offset: "1", color: "#F1EEFF" },
] as const;

/** Soft card shadow from the design (iOS shadow* + Android elevation). Cards have no border. */
export const shadows = {
  card: {
    shadowColor: "#0E1630",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  accent: {
    shadowColor: "#C2521D",
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
} as const;

export type ColorName = keyof typeof colors;

/** Loaded in app/_layout.tsx with expo-font; the names are the @expo-google-fonts exports. */
export const fonts = {
  display: "AnekLatin_700Bold", // headings
  displaySemi: "AnekLatin_600SemiBold",
  sans: "Inter_400Regular",
  sansSemi: "Inter_600SemiBold",
  sansBold: "Inter_700Bold",
  mono: "IBMPlexMono_500Medium",
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
  xxl: 40,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  button: 16,
  lg: 18,
  card: 22,
  xl: 28,
  pill: 999,
} as const;

/** Android/iOS guidance: anything tappable is at least 48 dp tall. */
export const touch = { minHeight: 48 } as const;

/**
 * Type scale. With custom fonts the weight lives in the font file, so no fontWeight here
 * (setting both makes Android fall back to the system font).
 */
export const type = {
  display: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34 },
  title: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28 },
  heading: { fontFamily: fonts.sansSemi, fontSize: 17, lineHeight: 24 },
  body: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.sansSemi, fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18 },
  label: {
    fontFamily: fonts.sansSemi,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  money: { fontFamily: fonts.mono, fontSize: 17, lineHeight: 22 },
  /** Pay on a job ticket: the biggest thing on the card (UI redesign, Dec 2026). */
  moneyLarge: { fontFamily: fonts.mono, fontSize: 22, lineHeight: 26 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;
