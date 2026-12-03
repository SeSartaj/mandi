import { FALLBACK_BASE_COLOR, generateThemePalette } from "./generate-theme";
import type {
  PredefinedThemeName,
  ThemeMode,
  ThemeName,
  ThemePalette,
} from "../types";

export const DEFAULT_THEME_MODE: ThemeMode = "system";
export const DEFAULT_THEME_NAME: ThemeName = "sunset";
/** Seed used the first time the custom theme is opened. */
export const DEFAULT_BASE_COLOR = FALLBACK_BASE_COLOR;

interface PredefinedThemeDefinition {
  name: PredefinedThemeName;
  /** Brand color the whole palette is derived from. */
  baseColor: string;
  /** Degrees the accent hue is rotated away from the brand hue. */
  accentHueShift: number;
}

/**
 * Every shipped palette is derived from one brand color through the same
 * generator the custom theme uses, so all themes share one recipe, one set of
 * contrast guarantees, and one place to change the design language.
 */
const PREDEFINED_THEME_DEFINITIONS = [
  { name: "default", baseColor: "#1447e6", accentHueShift: 150 },
  { name: "ocean", baseColor: "#0891b2", accentHueShift: 140 },
  { name: "forest", baseColor: "#16a34a", accentHueShift: 165 },
  { name: "purple", baseColor: "#7c3aed", accentHueShift: 150 },
  { name: "sunset", baseColor: "#ea580c", accentHueShift: 170 },
] as const satisfies readonly PredefinedThemeDefinition[];

export const PREDEFINED_THEME_NAMES = PREDEFINED_THEME_DEFINITIONS.map(
  ({ name }) => name,
);

export const THEME_NAMES: readonly ThemeName[] = [
  ...PREDEFINED_THEME_NAMES,
  "custom",
];

export const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];

/** Palettes are built once at module load and never recomputed. */
export const PREDEFINED_THEME_PALETTES: Readonly<
  Record<PredefinedThemeName, ThemePalette>
> = Object.freeze(
  Object.fromEntries(
    PREDEFINED_THEME_DEFINITIONS.map((definition) => [
      definition.name,
      generateThemePalette(definition.baseColor, {
        accentHueShift: definition.accentHueShift,
      }),
    ]),
  ) as Record<PredefinedThemeName, ThemePalette>,
);

export const PREDEFINED_THEME_BASE_COLORS: Readonly<
  Record<PredefinedThemeName, string>
> = Object.freeze(
  Object.fromEntries(
    PREDEFINED_THEME_DEFINITIONS.map(({ name, baseColor }) => [name, baseColor]),
  ) as Record<PredefinedThemeName, string>,
);

/** Curated starting points offered in the custom color picker. */
export const BASE_COLOR_PRESETS: readonly string[] = [
  "#2563eb",
  "#0891b2",
  "#0d9488",
  "#16a34a",
  "#65a30d",
  "#ca8a04",
  "#ea580c",
  "#dc2626",
  "#e11d48",
  "#db2777",
  "#9333ea",
  "#4f46e5",
];

export function isThemeMode(value: unknown): value is ThemeMode {
  return THEME_MODES.includes(value as ThemeMode);
}

export function isThemeName(value: unknown): value is ThemeName {
  return THEME_NAMES.includes(value as ThemeName);
}

export function isPredefinedThemeName(
  value: unknown,
): value is PredefinedThemeName {
  return PREDEFINED_THEME_NAMES.includes(value as PredefinedThemeName);
}

/** The brand color a palette is built from, used to seed the custom picker. */
export function getThemeBaseColor(name: ThemeName, customBaseColor: string) {
  return isPredefinedThemeName(name)
    ? PREDEFINED_THEME_BASE_COLORS[name]
    : customBaseColor;
}

/** Resolves the palette for a theme, generating the custom one on demand. */
export function getThemePalette(
  name: ThemeName,
  customPalette: ThemePalette,
): ThemePalette {
  return isPredefinedThemeName(name)
    ? PREDEFINED_THEME_PALETTES[name]
    : customPalette;
}
