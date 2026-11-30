/**
 * Gigssy mobile design tokens (doc 10): Ink, Paper, Amber, Teal, Coral.
 */
export const colors = {
  ink: "#141413",
  inkMuted: "#52514B",
  paper: "#FAF7F2",
  surface: "#FFFFFF",
  border: "#E5DFD3",
  amber: "#F59E0B",
  amberSoft: "#FEF3C7",
  teal: "#0D9488",
  tealSoft: "#CCFBF1",
  coral: "#F43F5E",
  coralSoft: "#FFE4E6",
} as const;

export const fonts = {
  display: "SpaceGrotesk_700Bold",
  sans: "Inter_400Regular",
  sansSemi: "Inter_600SemiBold",
  mono: "IBMPlexMono_500Medium",
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
} as const;
