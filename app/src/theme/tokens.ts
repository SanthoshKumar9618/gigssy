/**
 * Gigssy mobile design tokens (doc 10): Ink, Paper, Amber, Teal, Coral.
 * Ink (navy) and Amber are taken from the logo ("Gigssy logo.pdf", 3 Dec 2026).
 *
 * Screens never hard-code a colour, size or font: they use these names, so a brand change
 * is one edit here. Components in src/ui/ are the only place that turns tokens into styles.
 */
import type { TextStyle } from "react-native";

export const colors = {
  ink: "#16213D", // logo navy: text, primary buttons, splash/icon background
  inkMuted: "#52514B", // 7.4:1 on paper, fine for body text
  inkFaint: "#6E6B63", // placeholders, quiet icons, input outlines; 5:1 on paper
  paper: "#FAF7F2",
  cream: "#F7F4EB", // logo ticket body
  surface: "#FFFFFF",
  border: "#E5DFD3",
  borderStrong: "#C9C1B1",
  amber: "#F1A93B", // logo ticket stub
  amberSoft: "#FEF3C7",
  amberInk: "#92400E",
  teal: "#0F766E", // white text on it is 5.5:1 (was #0D9488 = 3.7:1, too low)
  tealSoft: "#CCFBF1",
  tealInk: "#115E59",
  coral: "#F43F5E", // icons and outlines only; text uses coralInk
  coralSoft: "#FFE4E6",
  coralInk: "#9F1239",
  onDark: "#FFFFFF",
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
  lg: 18,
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
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;
