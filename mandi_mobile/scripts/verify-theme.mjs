/**
 * Checks for the pure parts of the theme system.
 *
 * The project has no test runner, so this uses `node:test` (built in, no new
 * dependencies) together with the TypeScript loader in `scripts/ts-loader.mjs`.
 * Run it with `npm run verify:theme`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  clamp,
  CONTRAST,
  contrastRatio,
  ensureContrast,
  hexToOklch,
  hexToRgb,
  isValidHex,
  maxChromaFor,
  normalizeHex,
  normalizeHue,
  oklchToHex,
  readableForeground,
  relativeLuminance,
  rgbToHex,
} from "../src/features/theme/lib/color-utils.ts";
import {
  THEME_COLOR_TOKENS,
  THEME_COLOR_VARIABLES,
  THEME_CSS_VARIABLE_NAMES,
  toCssVariables,
} from "../src/features/theme/lib/css-variables.ts";
import {
  CONTRAST_PAIRS,
  FALLBACK_BASE_COLOR,
  generateThemePalette,
  THEME_GENERATOR_VERSION,
} from "../src/features/theme/lib/generate-theme.ts";
import {
  DEFAULT_THEME_PREFERENCES,
  parseThemePreferences,
  serializeThemePreferences,
  THEME_STORAGE_VERSION,
} from "../src/features/theme/api/storage.ts";
import {
  BASE_COLOR_PRESETS,
  DEFAULT_BASE_COLOR,
  PREDEFINED_THEME_BASE_COLORS,
  PREDEFINED_THEME_NAMES,
  PREDEFINED_THEME_PALETTES,
  isThemeMode,
  isThemeName,
} from "../src/features/theme/lib/themes.ts";

const projectFile = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

/* ------------------------------ hex parsing ------------------------------ */

test("normalizes three-digit hex values", () => {
  assert.equal(normalizeHex("#FFF"), "#ffffff");
  assert.equal(normalizeHex("FFF"), "#ffffff");
  assert.equal(normalizeHex("#0a3"), "#00aa33");
  assert.equal(normalizeHex("  #AbC  "), "#aabbcc");
});

test("normalizes six-digit hex values", () => {
  assert.equal(normalizeHex("#2563EB"), "#2563eb");
  assert.equal(normalizeHex("2563EB"), "#2563eb");
  assert.equal(normalizeHex("2563eb"), "#2563eb");
});

test("rejects invalid colors", () => {
  for (const input of [
    "",
    "#",
    "#12",
    "#12345",
    "#1234567",
    "#GGGGGG",
    "rgb(0,0,0)",
    "blue",
    "##ffffff",
    "#ffff",
  ]) {
    assert.equal(normalizeHex(input), null, `expected ${input} to be rejected`);
    assert.equal(isValidHex(input), false);
  }
});

/* ---------------------------- color conversion --------------------------- */

test("converts between hex and rgb", () => {
  assert.deepEqual(hexToRgb("#000000"), { r: 0, g: 0, b: 0 });
  assert.deepEqual(hexToRgb("#ffffff"), { r: 1, g: 1, b: 1 });
  assert.equal(rgbToHex({ r: 1, g: 0, b: 0 }), "#ff0000");
  assert.equal(rgbToHex({ r: -5, g: 0.5, b: 12 }), "#0080ff");
});

test("round-trips hex through OKLCh", () => {
  for (const hex of ["#2563eb", "#16a34a", "#ea580c", "#7c3aed", "#808080"]) {
    assert.equal(oklchToHex(hexToOklch(hex)), hex);
  }
});

test("keeps OKLCh conversions inside the sRGB gamut", () => {
  // An impossible chroma must be gamut-mapped rather than clipped per channel.
  const hex = oklchToHex({ l: 0.6, c: 0.9, h: 250 });
  assert.match(hex, /^#[0-9a-f]{6}$/);
  const { h } = hexToOklch(hex);
  assert.ok(Math.abs(h - 250) < 6, `hue drifted to ${h}`);
});

test("treats grey as achromatic with a stable hue", () => {
  assert.equal(hexToOklch("#808080").c < 0.001, true);
  assert.equal(hexToOklch("#808080").h, 0);
});

test("finds the chroma ceiling for a lightness and hue", () => {
  for (const hue of [0, 60, 145, 220, 300]) {
    for (const lightness of [0.3, 0.5, 0.7, 0.9]) {
      const max = maxChromaFor(lightness, hue);
      assert.ok(max > 0, `no chroma available at L=${lightness} H=${hue}`);

      // At the ceiling the color still round-trips; past it, it is clipped.
      const atMax = hexToOklch(oklchToHex({ l: lightness, c: max, h: hue }));
      assert.ok(
        Math.abs(atMax.c - max) < 0.01,
        `L=${lightness} H=${hue}: ${atMax.c} vs ${max}`,
      );
      const beyond = hexToOklch(
        oklchToHex({ l: lightness, c: max + 0.08, h: hue }),
      );
      assert.ok(
        beyond.c < max + 0.02,
        `chroma beyond the gamut was not mapped back at L=${lightness} H=${hue}`,
      );
    }
  }

  // At the lightness extremes every hue collapses onto the same color, which
  // is why the picker's brightness track stops short of both ends.
  for (const hue of [0, 145, 300]) {
    assert.equal(oklchToHex({ l: 0, c: maxChromaFor(0, hue), h: hue }), "#000000");
    assert.equal(oklchToHex({ l: 1, c: maxChromaFor(1, hue), h: hue }), "#ffffff");
  }
});

test("round-trips the picker's hue/saturation/brightness decomposition", () => {
  // The color picker stores saturation as a share of the reachable chroma;
  // rebuilding the color from those three parts must return the same hex.
  for (const hex of [
    "#2563eb",
    "#16a34a",
    "#ea580c",
    "#7c3aed",
    "#0891b2",
    "#808080",
    "#1a1a1a",
  ]) {
    const { l, c, h } = hexToOklch(hex);
    const max = maxChromaFor(l, h);
    const saturation = max > 0 ? Math.min(c / max, 1) : 0;
    assert.equal(oklchToHex({ l, c: saturation * max, h }), hex);
  }
});

test("normalizes hues onto the circle", () => {
  assert.equal(normalizeHue(0), 0);
  assert.equal(normalizeHue(360), 0);
  assert.equal(normalizeHue(-30), 330);
  assert.equal(normalizeHue(390), 30);
});

test("clamps numbers", () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
});

/* ------------------------- luminance and contrast ------------------------ */

test("computes WCAG relative luminance", () => {
  assert.equal(relativeLuminance(hexToRgb("#ffffff")), 1);
  assert.equal(relativeLuminance(hexToRgb("#000000")), 0);
  // Reference value for mid grey from the WCAG definition.
  assert.ok(
    Math.abs(relativeLuminance(hexToRgb("#808080")) - 0.2159) < 0.001,
    "mid grey luminance",
  );
});

test("computes WCAG contrast ratios", () => {
  assert.ok(Math.abs(contrastRatio("#ffffff", "#000000") - 21) < 1e-9);
  assert.equal(contrastRatio("#ffffff", "#ffffff"), 1);
  // Symmetric regardless of argument order.
  assert.equal(
    contrastRatio("#2563eb", "#ffffff"),
    contrastRatio("#ffffff", "#2563eb"),
  );
});

test("selects a readable foreground by measured contrast", () => {
  const candidates = { light: "#ffffff", dark: "#111111" };

  // A saturated yellow is bright: a fixed "is it dark?" test gets this wrong.
  assert.ok(
    contrastRatio(readableForeground("#ffd400", candidates), "#ffd400") >=
      CONTRAST.text,
  );
  assert.ok(
    contrastRatio(readableForeground("#0b1020", candidates), "#0b1020") >=
      CONTRAST.text,
  );
  assert.ok(
    contrastRatio(readableForeground("#7f7f7f", candidates), "#7f7f7f") >=
      CONTRAST.text,
  );
});

test("raises contrast without changing hue", () => {
  const background = "#f8faff";
  const adjusted = ensureContrast("#c9d4ff", background, CONTRAST.text);
  assert.ok(contrastRatio(adjusted, background) >= CONTRAST.text);
  assert.ok(
    Math.abs(hexToOklch(adjusted).h - hexToOklch("#c9d4ff").h) < 2,
    "hue should be preserved",
  );
});

test("leaves a compliant foreground untouched", () => {
  assert.equal(ensureContrast("#000000", "#ffffff", CONTRAST.text), "#000000");
});

/* --------------------------- palette generation -------------------------- */

const paletteTargets = (colors, label) => {
  for (const [foreground, background] of CONTRAST_PAIRS) {
    const ratio = contrastRatio(colors[foreground], colors[background]);
    assert.ok(
      ratio >= CONTRAST.text,
      `${label}: ${foreground}/${background} is ${ratio.toFixed(2)}:1`,
    );
  }

  const mutedOnBackground = contrastRatio(
    colors.mutedForeground,
    colors.background,
  );
  assert.ok(
    mutedOnBackground >= CONTRAST.text,
    `${label}: mutedForeground/background is ${mutedOnBackground.toFixed(2)}:1`,
  );

  for (const token of ["input", "ring"]) {
    const ratio = contrastRatio(colors[token], colors.background);
    assert.ok(
      ratio >= CONTRAST.largeText,
      `${label}: ${token}/background is ${ratio.toFixed(2)}:1`,
    );
  }

  const border = contrastRatio(colors.border, colors.background);
  assert.ok(
    border >= CONTRAST.subtleBorder,
    `${label}: border/background is ${border.toFixed(2)}:1`,
  );
};

test("generates a complete light palette from one base color", () => {
  const { light } = generateThemePalette("#2563eb");
  for (const token of THEME_COLOR_TOKENS) {
    assert.match(light[token], /^#[0-9a-f]{6}$/, `${token} must be a hex color`);
  }
  assert.ok(
    relativeLuminance(hexToRgb(light.background)) > 0.7,
    "light backgrounds should be light",
  );
  // Surfaces have to stay distinguishable from the page.
  assert.notEqual(light.surface, light.background);
  assert.notEqual(light.card, light.background);
  // Softly tinted neutrals rather than pure white or black.
  assert.notEqual(light.background, "#ffffff");
  assert.notEqual(light.foreground, "#000000");
  paletteTargets(light, "generated light");
});

test("generates a complete dark palette from the same base color", () => {
  const { dark } = generateThemePalette("#2563eb");
  assert.ok(
    relativeLuminance(hexToRgb(dark.background)) < 0.06,
    "dark backgrounds should be dark",
  );
  assert.notEqual(dark.surface, dark.background);
  assert.notEqual(dark.card, dark.surface);
  assert.notEqual(dark.background, "#000000");
  assert.notEqual(dark.foreground, "#ffffff");
  paletteTargets(dark, "generated dark");
});

test("keeps the brand hue in the generated primary", () => {
  for (const base of ["#2563eb", "#16a34a", "#ea580c", "#db2777"]) {
    const baseHue = hexToOklch(base).h;
    const { light, dark } = generateThemePalette(base);
    assert.ok(
      Math.abs(hexToOklch(light.primary).h - baseHue) < 3,
      `light primary hue drifted for ${base}`,
    );
    assert.ok(
      Math.abs(hexToOklch(dark.primary).h - baseHue) < 3,
      `dark primary hue drifted for ${base}`,
    );
  }
});

test("survives extreme and achromatic base colors", () => {
  for (const base of ["#000000", "#ffffff", "#808080", "#00ff00", "#ffff00"]) {
    const palette = generateThemePalette(base);
    paletteTargets(palette.light, `light from ${base}`);
    paletteTargets(palette.dark, `dark from ${base}`);
  }
});

test("accepts every offered preset and predefined base color", () => {
  for (const base of [
    ...BASE_COLOR_PRESETS,
    ...Object.values(PREDEFINED_THEME_BASE_COLORS),
  ]) {
    const palette = generateThemePalette(base);
    paletteTargets(palette.light, `light from ${base}`);
    paletteTargets(palette.dark, `dark from ${base}`);
  }
});

test("generates deterministic palettes", () => {
  const first = generateThemePalette("#0f766e");
  const second = generateThemePalette("#0F766E");
  assert.deepEqual(first, second);
  // Equal by value even when the cache is bypassed with a different accent.
  assert.deepEqual(
    generateThemePalette("#0f766e", { accentHueShift: 90 }),
    generateThemePalette("#0f766e", { accentHueShift: 90 }),
  );
  assert.notDeepEqual(first, generateThemePalette("#0f766e", { accentHueShift: 90 }));
});

test("falls back to the default seed for unusable base colors", () => {
  assert.deepEqual(
    generateThemePalette("not-a-color"),
    generateThemePalette(FALLBACK_BASE_COLOR),
  );
});

test("every predefined palette is readable in both appearances", () => {
  for (const name of PREDEFINED_THEME_NAMES) {
    const palette = PREDEFINED_THEME_PALETTES[name];
    paletteTargets(palette.light, `${name} light`);
    paletteTargets(palette.dark, `${name} dark`);
  }
});

/* ------------------------------- variables ------------------------------- */

test("maps every semantic token to a CSS variable", () => {
  const variables = toCssVariables(PREDEFINED_THEME_PALETTES.default.light);
  assert.equal(Object.keys(variables).length, THEME_COLOR_TOKENS.length);
  for (const token of THEME_COLOR_TOKENS) {
    assert.equal(
      variables[THEME_COLOR_VARIABLES[token]],
      PREDEFINED_THEME_PALETTES.default.light[token],
    );
  }
});

test("metro keeps every theme variable out of compile-time inlining", () => {
  const metro = projectFile("metro.config.js");
  const excluded = new Set(
    [...metro.matchAll(/"(--[a-z0-9-]+)"/g)].map((match) => match[1]),
  );
  for (const name of THEME_CSS_VARIABLE_NAMES) {
    assert.ok(
      excluded.has(name),
      `${name} is missing from inlineVariables.exclude in metro.config.js`,
    );
  }
});

test("global.css declares every theme variable for both appearances", () => {
  const css = projectFile("src/app/global.css");
  const darkBlock = css.slice(css.indexOf("prefers-color-scheme: dark"));
  const lightBlock = css.slice(0, css.indexOf("prefers-color-scheme: dark"));

  for (const name of THEME_CSS_VARIABLE_NAMES) {
    assert.ok(
      lightBlock.includes(`  --color-${name.slice(2)}: var(${name});`),
      `${name} is not exposed through @theme inline`,
    );
    assert.ok(
      new RegExp(`${name}:\\s*#[0-9a-f]{6};`).test(lightBlock),
      `${name} has no :root default`,
    );
    assert.ok(
      new RegExp(`${name}:\\s*#[0-9a-f]{6};`).test(darkBlock),
      `${name} has no dark default`,
    );
  }
});

test("global.css defaults match the default palette", () => {
  const css = projectFile("src/app/global.css");
  const darkIndex = css.indexOf("prefers-color-scheme: dark");

  for (const [mode, block] of [
    ["light", css.slice(0, darkIndex)],
    ["dark", css.slice(darkIndex)],
  ]) {
    for (const token of THEME_COLOR_TOKENS) {
      const name = THEME_COLOR_VARIABLES[token];
      const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6});`));
      assert.equal(
        match?.[1],
        PREDEFINED_THEME_PALETTES.default[mode][token],
        `${mode} ${name} is stale in global.css`,
      );
    }
  }
});

/* -------------------------------- storage -------------------------------- */

test("accepts a valid stored record", () => {
  const stored = serializeThemePreferences({
    mode: "dark",
    themeName: "ocean",
    baseColor: "#0891b2",
    customPalette: null,
  });
  const parsed = parseThemePreferences(stored);
  assert.equal(parsed.mode, "dark");
  assert.equal(parsed.themeName, "ocean");
  assert.equal(parsed.baseColor, "#0891b2");
  assert.deepEqual(parsed.customPalette, generateThemePalette("#0891b2"));
});

test("falls back to defaults for missing or corrupt storage", () => {
  for (const raw of [
    null,
    "",
    "not json",
    "[]",
    "null",
    '{"version":0,"mode":"dark"}',
    JSON.stringify({ version: THEME_STORAGE_VERSION + 1, mode: "dark" }),
  ]) {
    assert.deepEqual(parseThemePreferences(raw), DEFAULT_THEME_PREFERENCES);
  }
});

test("repairs individual invalid fields", () => {
  const parsed = parseThemePreferences(
    JSON.stringify({
      version: THEME_STORAGE_VERSION,
      generatorVersion: THEME_GENERATOR_VERSION,
      mode: "sepia",
      themeName: "neon",
      baseColor: "nope",
      customPalette: { light: {}, dark: {} },
    }),
  );
  assert.deepEqual(parsed, DEFAULT_THEME_PREFERENCES);
});

test("normalizes a shorthand stored base color", () => {
  const parsed = parseThemePreferences(
    JSON.stringify({
      version: THEME_STORAGE_VERSION,
      generatorVersion: THEME_GENERATOR_VERSION,
      mode: "light",
      themeName: "custom",
      baseColor: "#F0A",
      customPalette: null,
    }),
  );
  assert.equal(parsed.baseColor, "#ff00aa");
});

test("discards palettes produced by an older generator", () => {
  const parsed = parseThemePreferences(
    JSON.stringify({
      version: THEME_STORAGE_VERSION,
      generatorVersion: THEME_GENERATOR_VERSION - 1,
      mode: "light",
      themeName: "custom",
      baseColor: "#2563eb",
      customPalette: generateThemePalette("#2563eb"),
    }),
  );
  assert.equal(parsed.customPalette, null);
  assert.equal(parsed.baseColor, "#2563eb");
});

test("rejects a palette that is missing a token", () => {
  const broken = structuredClone(generateThemePalette("#2563eb"));
  delete broken.light.ring;
  const parsed = parseThemePreferences(
    JSON.stringify({
      version: THEME_STORAGE_VERSION,
      generatorVersion: THEME_GENERATOR_VERSION,
      mode: "light",
      themeName: "custom",
      baseColor: "#2563eb",
      customPalette: broken,
    }),
  );
  assert.equal(parsed.customPalette, null);
});

test("resetting the custom theme restores the default seed", () => {
  // `resetCustomTheme()` sets the base color back to DEFAULT_BASE_COLOR and
  // regenerates; the persisted result must match a fresh default palette.
  const reset = {
    ...DEFAULT_THEME_PREFERENCES,
    themeName: "custom",
    baseColor: DEFAULT_BASE_COLOR,
    customPalette: generateThemePalette(DEFAULT_BASE_COLOR),
  };
  const parsed = parseThemePreferences(serializeThemePreferences(reset));
  assert.equal(parsed.baseColor, DEFAULT_BASE_COLOR);
  assert.deepEqual(parsed.customPalette, generateThemePalette(DEFAULT_BASE_COLOR));
});

test("guards theme mode and name values", () => {
  assert.equal(isThemeMode("system"), true);
  assert.equal(isThemeMode("sepia"), false);
  assert.equal(isThemeName("custom"), true);
  assert.equal(isThemeName("neon"), false);
});
