/**
 * Appearance mode chosen by the user. `system` follows the device color scheme.
 * This is intentionally separate from the selected color palette.
 */
export type ThemeMode = "system" | "light" | "dark";

/** The appearance actually in use once `system` has been resolved. */
export type ResolvedThemeMode = "light" | "dark";

/** Identifier of a color palette. `custom` is generated from a single base color. */
export type ThemeName =
  | "default"
  | "ocean"
  | "forest"
  | "purple"
  | "sunset"
  | "custom";

/** Every palette that ships with the app (everything except `custom`). */
export type PredefinedThemeName = Exclude<ThemeName, "custom">;

/**
 * Semantic color tokens. Every value is a normalized `#rrggbb` string so it can
 * be handed straight to React Native, NativeWind variables and navigation.
 */
export interface ThemeColors {
  background: string;
  foreground: string;

  surface: string;
  surfaceForeground: string;

  card: string;
  cardForeground: string;

  popover: string;
  popoverForeground: string;

  primary: string;
  primaryForeground: string;

  secondary: string;
  secondaryForeground: string;

  accent: string;
  accentForeground: string;

  muted: string;
  mutedForeground: string;

  border: string;
  input: string;
  ring: string;

  destructive: string;
  destructiveForeground: string;

  success: string;
  successForeground: string;

  warning: string;
  warningForeground: string;

  info: string;
  infoForeground: string;

  /** Scrim used behind modals and bottom sheets. */
  overlay: string;

  chart1: string;
  chart2: string;
  chart3: string;
  chart4: string;
  chart5: string;

  sidebar: string;
  sidebarForeground: string;
  sidebarPrimary: string;
  sidebarPrimaryForeground: string;
  sidebarAccent: string;
  sidebarAccentForeground: string;
  sidebarBorder: string;
  sidebarRing: string;
}

/** A complete palette: the same theme in both appearances. */
export interface ThemePalette {
  light: ThemeColors;
  dark: ThemeColors;
}

/** Runtime variables handed to NativeWind's `VariableContextProvider`. */
export type ThemeCssVariables = Record<`--${string}`, string>;

/** The persisted user selection. */
export interface ThemePreferences {
  mode: ThemeMode;
  themeName: ThemeName;
  /** Normalized `#rrggbb` seed for the custom palette. */
  baseColor: string;
  /** Cached custom palette; regenerated when absent or stale. */
  customPalette: ThemePalette | null;
}

/** Metadata describing a palette in the settings UI. */
export interface ThemeOption {
  name: ThemeName;
  baseColor: string;
  palette: ThemePalette;
}
