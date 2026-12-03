import type { ThemeColors, ThemeCssVariables } from "../types";

/**
 * Single source of truth mapping semantic tokens to the CSS variables declared
 * in `src/app/global.css`.
 *
 * `global.css` wires these through `@theme inline`, so `bg-primary` compiles to
 * `background-color: var(--primary)` and swapping the variable at runtime is
 * enough to retheme the app. The same list is mirrored in `metro.config.js`
 * under `inlineVariables.exclude` so the compiler never folds these values into
 * the stylesheet; `npm run verify:theme` fails if the two drift apart.
 */
export const THEME_COLOR_VARIABLES = {
  background: "--background",
  foreground: "--foreground",

  surface: "--surface",
  surfaceForeground: "--surface-foreground",

  card: "--card",
  cardForeground: "--card-foreground",

  popover: "--popover",
  popoverForeground: "--popover-foreground",

  primary: "--primary",
  primaryForeground: "--primary-foreground",

  secondary: "--secondary",
  secondaryForeground: "--secondary-foreground",

  accent: "--accent",
  accentForeground: "--accent-foreground",

  muted: "--muted",
  mutedForeground: "--muted-foreground",

  border: "--border",
  input: "--input",
  ring: "--ring",

  destructive: "--destructive",
  destructiveForeground: "--destructive-foreground",

  success: "--success",
  successForeground: "--success-foreground",

  warning: "--warning",
  warningForeground: "--warning-foreground",

  info: "--info",
  infoForeground: "--info-foreground",

  overlay: "--overlay",

  chart1: "--chart-1",
  chart2: "--chart-2",
  chart3: "--chart-3",
  chart4: "--chart-4",
  chart5: "--chart-5",

  sidebar: "--sidebar",
  sidebarForeground: "--sidebar-foreground",
  sidebarPrimary: "--sidebar-primary",
  sidebarPrimaryForeground: "--sidebar-primary-foreground",
  sidebarAccent: "--sidebar-accent",
  sidebarAccentForeground: "--sidebar-accent-foreground",
  sidebarBorder: "--sidebar-border",
  sidebarRing: "--sidebar-ring",
} as const satisfies Record<keyof ThemeColors, `--${string}`>;

export const THEME_COLOR_TOKENS = Object.keys(
  THEME_COLOR_VARIABLES,
) as (keyof ThemeColors)[];

export const THEME_CSS_VARIABLE_NAMES = Object.values(
  THEME_COLOR_VARIABLES,
) as `--${string}`[];

/** Converts a palette into the variable map NativeWind applies at runtime. */
export function toCssVariables(colors: ThemeColors): ThemeCssVariables {
  const variables: ThemeCssVariables = {};
  for (const token of THEME_COLOR_TOKENS) {
    variables[THEME_COLOR_VARIABLES[token]] = colors[token];
  }
  return variables;
}
