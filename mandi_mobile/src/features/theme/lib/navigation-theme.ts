import { DarkTheme, DefaultTheme, type Theme } from "expo-router";

import type { ResolvedThemeMode, ThemeColors } from "../types";

/**
 * Maps the semantic palette onto the navigation theme so headers, screen
 * backgrounds and native transitions use the same colors as the rest of the UI.
 * Only the colors are overridden; typography keeps the platform defaults.
 */
export function createNavigationTheme(
  colors: ThemeColors,
  mode: ResolvedThemeMode,
): Theme {
  const base = mode === "dark" ? DarkTheme : DefaultTheme;

  return {
    ...base,
    dark: mode === "dark",
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}
