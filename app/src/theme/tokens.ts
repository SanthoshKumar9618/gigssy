/**
 * Gigssy mobile design tokens (doc 10): Ink, Paper, Amber, Teal, Coral.
 * Ink (navy) and Amber are taken from the logo ("Gigssy logo.pdf", 3 Dec 2026).
 *
 * Screens never hard-code a colour, size or font: they use these names, so a brand change
 * is one edit here. Components in src/ui/ are the only place that turns tokens into styles.
 */
import type { TextStyle } from "react-native";

export const colors = {
  // Visual system v2 (design canvas, 11 Dec 2026): cool grey page, white cards, navy chrome,
  // amber for the one action that moves a gig forward. Contrast checked (WCAG AA, 4.5:1).
  navy: "#0E1630", // darkest navy: floating tab dock, hero blocks; text on amber is 8.9:1
  ink: "#16213D", // logo navy: text, dark buttons, splash/icon background (14.5:1 on paper)
  inkMuted: "#5B6478", // secondary text: 5.4:1 on paper, 5.9:1 on white
  inkFaint: "#636C80", // placeholders, quiet icons, input outlines; 4.8:1 on paper
  paper: "#F3F4F8", // page background; cards sit on it in white
  cream: "#F7F4EB", // logo ticket body
  surface: "#FFFFFF",
  surfaceMuted: "#EEF0F5", // neutral chips and tags (13.9:1 for ink text)
  border: "#E3E7EF",
  borderStrong: "#CDD3DF",
  amber: "#F1A93B", // logo ticket stub: primary action, active tab
  amberSoft: "#FFF4DE",
  amberInk: "#8A4B05", // 6.2:1 on amberSoft
  teal: "#0F766E", // verified, success; white text on it is 5.5:1
  tealSoft: "#DDF5F0",
  tealInk: "#0B5B55", // 7.0:1 on tealSoft
  coral: "#E11D48", // icons and outlines only; text uses coralInk
  coralSoft: "#FFE8EC",
  coralBorder: "#F3B3C1", // outline of the danger button
  coralInk: "#B4123A", // urgent, danger, report: 6.8:1 on white
  onDark: "#FFFFFF",
  onDarkMuted: "#B7C0D8", // inactive tab labels on navy: 9.8:1
  dockPressed: "rgba(255, 255, 255, 0.08)", // pressed tab on the navy dock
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
    shadowColor: "#F1A93B",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
} as const;

export type ColorName = keyof typeof colors;

/** Loaded in app/_layout.tsx with expo-font; the names are the @expo-google-fonts exports. */
export const fonts = {
  display: "SpaceGrotesk_700Bold",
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
  card: 20,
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
