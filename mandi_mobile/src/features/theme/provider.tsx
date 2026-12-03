import * as SystemUI from "expo-system-ui";
import { ThemeProvider as NavigationThemeProvider, type Theme } from "expo-router";
import { VariableContextProvider } from "nativewind";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Appearance, useColorScheme } from "react-native";

import { normalizeHex } from "./lib/color-utils";
import { toCssVariables } from "./lib/css-variables";
import { generateThemePalette } from "./lib/generate-theme";
import { createNavigationTheme } from "./lib/navigation-theme";
import { DEFAULT_BASE_COLOR, getThemePalette, THEME_NAMES } from "./lib/themes";
import {
  DEFAULT_THEME_PREFERENCES,
  loadThemePreferences,
  saveThemePreferences,
} from "./api/storage";
import type {
  ResolvedThemeMode,
  ThemeColors,
  ThemeCssVariables,
  ThemeMode,
  ThemeName,
  ThemePalette,
  ThemePreferences,
} from "./types";

/** Hydration never blocks the splash screen for longer than this. */
const HYDRATION_TIMEOUT_MS = 3000;

export interface AppThemeContextValue {
  mode: ThemeMode;
  themeName: ThemeName;
  resolvedMode: ResolvedThemeMode;

  baseColor: string;
  colors: ThemeColors;

  lightColors: ThemeColors;
  darkColors: ThemeColors;

  availableThemes: readonly ThemeName[];
  navigationTheme: Theme;
  isLoading: boolean;

  setMode: (mode: ThemeMode) => void;
  setThemeName: (theme: ThemeName) => void;
  setBaseColor: (color: string) => void;

  generateCustomTheme: (color: string) => void;
  resetCustomTheme: () => void;
}

export const AppThemeContext = createContext<AppThemeContextValue | null>(null);

function withTimeout<T>(promise: Promise<T>, fallback: T, ms: number) {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    void promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

/**
 * Keeps the `dark:` utility variants and any platform chrome in sync with the
 * selected appearance. `unspecified` hands control back to the device.
 */
function applyAppearance(mode: ThemeMode) {
  Appearance.setColorScheme(mode === "system" ? "unspecified" : mode);
}

export function AppThemeProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<ThemePreferences>(
    DEFAULT_THEME_PREFERENCES,
  );
  const [isLoading, setIsLoading] = useState(true);
  const systemScheme = useColorScheme();
  const persistedPreferences = useRef<ThemePreferences | null>(null);

  useEffect(() => {
    let mounted = true;

    void withTimeout(
      loadThemePreferences(),
      DEFAULT_THEME_PREFERENCES,
      HYDRATION_TIMEOUT_MS,
    ).then((restored) => {
      if (!mounted) return;
      // Applied before the first themed render so the app never paints the
      // wrong appearance and then corrects itself.
      applyAppearance(restored.mode);
      persistedPreferences.current = restored;
      setPreferences(restored);
      setIsLoading(false);
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (isLoading) return;
    applyAppearance(preferences.mode);
  }, [isLoading, preferences.mode]);

  useEffect(() => {
    // Skips the redundant write of the values that were just restored.
    if (isLoading || persistedPreferences.current === preferences) return;
    persistedPreferences.current = preferences;
    void saveThemePreferences(preferences);
  }, [isLoading, preferences]);

  const resolvedMode: ResolvedThemeMode =
    preferences.mode === "system"
      ? systemScheme === "dark"
        ? "dark"
        : "light"
      : preferences.mode;

  const customPalette = useMemo<ThemePalette>(
    () =>
      preferences.customPalette ?? generateThemePalette(preferences.baseColor),
    [preferences.customPalette, preferences.baseColor],
  );

  const palette = useMemo(
    () => getThemePalette(preferences.themeName, customPalette),
    [preferences.themeName, customPalette],
  );

  const colors = palette[resolvedMode];

  const variables = useMemo<ThemeCssVariables>(
    () => toCssVariables(colors),
    [colors],
  );

  const navigationTheme = useMemo(
    () => createNavigationTheme(colors, resolvedMode),
    [colors, resolvedMode],
  );

  useEffect(() => {
    // Paints the native root view so navigation transitions never flash white.
    void SystemUI.setBackgroundColorAsync(colors.background).catch((error) => {
      console.warn("[theme] Unable to set the root background color.", error);
    });
  }, [colors.background]);

  const setMode = useCallback((mode: ThemeMode) => {
    applyAppearance(mode);
    setPreferences((current) =>
      current.mode === mode ? current : { ...current, mode },
    );
  }, []);

  const setThemeName = useCallback((themeName: ThemeName) => {
    setPreferences((current) =>
      current.themeName === themeName ? current : { ...current, themeName },
    );
  }, []);

  const setBaseColor = useCallback((color: string) => {
    const baseColor = normalizeHex(color);
    if (!baseColor) {
      console.warn(`[theme] Ignoring invalid base color: ${color}`);
      return;
    }

    setPreferences((current) =>
      current.baseColor === baseColor
        ? current
        : {
            ...current,
            baseColor,
            customPalette: generateThemePalette(baseColor),
          },
    );
  }, []);

  const generateCustomTheme = useCallback((color: string) => {
    const baseColor = normalizeHex(color);
    if (!baseColor) {
      console.warn(`[theme] Ignoring invalid base color: ${color}`);
      return;
    }

    setPreferences((current) =>
      current.themeName === "custom" && current.baseColor === baseColor
        ? current
        : {
            ...current,
            themeName: "custom",
            baseColor,
            customPalette: generateThemePalette(baseColor),
          },
    );
  }, []);

  const resetCustomTheme = useCallback(() => {
    setPreferences((current) =>
      current.baseColor === DEFAULT_BASE_COLOR
        ? current
        : {
            ...current,
            baseColor: DEFAULT_BASE_COLOR,
            customPalette: generateThemePalette(DEFAULT_BASE_COLOR),
          },
    );
  }, []);

  const value = useMemo<AppThemeContextValue>(
    () => ({
      mode: preferences.mode,
      themeName: preferences.themeName,
      resolvedMode,
      baseColor: preferences.baseColor,
      colors,
      lightColors: palette.light,
      darkColors: palette.dark,
      availableThemes: THEME_NAMES,
      navigationTheme,
      isLoading,
      setMode,
      setThemeName,
      setBaseColor,
      generateCustomTheme,
      resetCustomTheme,
    }),
    [
      colors,
      generateCustomTheme,
      isLoading,
      navigationTheme,
      palette.dark,
      palette.light,
      preferences.baseColor,
      preferences.mode,
      preferences.themeName,
      resetCustomTheme,
      resolvedMode,
      setBaseColor,
      setMode,
      setThemeName,
    ],
  );

  // Nothing is rendered until the stored theme is known; the splash screen is
  // still up at this point, so there is no flash of the wrong palette.
  if (isLoading) return null;

  return (
    <AppThemeContext.Provider value={value}>
      <VariableContextProvider value={variables}>
        <NavigationThemeProvider value={navigationTheme}>
          {children}
        </NavigationThemeProvider>
      </VariableContextProvider>
    </AppThemeContext.Provider>
  );
}
