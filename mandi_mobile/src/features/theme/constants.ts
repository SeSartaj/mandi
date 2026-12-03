import type { ThemeMode, ThemeName } from "./types";

/**
 * Translation keys for theme values, written out rather than interpolated so
 * i18next can type-check them and so a missing locale entry fails at build time.
 */
export const MODE_LABEL_KEYS = {
  system: "settings.appearance.mode.system",
  light: "settings.appearance.mode.light",
  dark: "settings.appearance.mode.dark",
} as const satisfies Record<ThemeMode, string>;

export const THEME_LABEL_KEYS = {
  default: "settings.appearance.palette.default",
  ocean: "settings.appearance.palette.ocean",
  forest: "settings.appearance.palette.forest",
  purple: "settings.appearance.palette.purple",
  sunset: "settings.appearance.palette.sunset",
  custom: "settings.appearance.palette.custom",
} as const satisfies Record<ThemeName, string>;
