/**
 * Dependency-free color math for the theme system.
 *
 * Palette generation happens in OKLCh because it is perceptually uniform:
 * changing lightness keeps the perceived hue and saturation stable, which is
 * what makes a generated ramp look designed instead of arithmetic. Contrast
 * decisions use WCAG relative luminance on sRGB, because that is what the
 * success criteria are defined against.
 */

/** sRGB channels in the 0-1 range. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** OKLCh: lightness 0-1, chroma (unbounded, roughly 0-0.4 in sRGB), hue in degrees. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

interface Oklab {
  l: number;
  a: number;
  b: number;
}

const HEX_PATTERN = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Wraps a hue into [0, 360). */
export function normalizeHue(hue: number): number {
  const wrapped = hue % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/**
 * Accepts `#RGB`, `RGB`, `#RRGGBB` and `RRGGBB` in any case and returns a
 * normalized lowercase `#rrggbb` string, or `null` when the input is not a
 * valid color.
 */
export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  if (!HEX_PATTERN.test(trimmed)) return null;

  const digits = (
    trimmed.startsWith("#") ? trimmed.slice(1) : trimmed
  ).toLowerCase();

  if (digits.length === 3) {
    const [r, g, b] = digits;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return `#${digits}`;
}

export function isValidHex(input: string): boolean {
  return normalizeHex(input) !== null;
}

export function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHex(hex);
  if (!normalized) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16) / 255,
    g: Number.parseInt(normalized.slice(3, 5), 16) / 255,
    b: Number.parseInt(normalized.slice(5, 7), 16) / 255,
  };
}

function channelToHex(value: number): string {
  return Math.round(clamp(value, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`;
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** sRGB to OKLab, using the matrices published with the OKLab color space. */
function rgbToOklab({ r, g, b }: Rgb): Oklab {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab to sRGB. Channels may fall outside 0-1 when the color is out of gamut. */
function oklabToRgb(lab: Oklab): Rgb {
  const l = (lab.l + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3;
  const m = (lab.l - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3;
  const s = (lab.l - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3;

  return {
    r: linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const { l, a, b } = rgbToOklab(rgb);
  const chroma = Math.sqrt(a * a + b * b);
  // Hue is meaningless for achromatic colors; pin it to 0 so results stay stable.
  const hue =
    chroma < 1e-6 ? 0 : normalizeHue((Math.atan2(b, a) * 180) / Math.PI);
  return { l: clamp(l, 0, 1), c: chroma, h: hue };
}

function oklchToRgbUnclamped({ l, c, h }: Oklch): Rgb {
  const radians = (normalizeHue(h) * Math.PI) / 180;
  return oklabToRgb({
    l: clamp(l, 0, 1),
    a: c * Math.cos(radians),
    b: c * Math.sin(radians),
  });
}

function isInGamut({ r, g, b }: Rgb): boolean {
  const epsilon = 1e-4;
  return (
    r >= -epsilon &&
    r <= 1 + epsilon &&
    g >= -epsilon &&
    g <= 1 + epsilon &&
    b >= -epsilon &&
    b <= 1 + epsilon
  );
}

/**
 * Converts OKLCh to sRGB, reducing chroma until the color fits the display
 * gamut. Clipping the channels instead would shift the hue of saturated colors.
 */
export function oklchToRgb(color: Oklch): Rgb {
  const requested = { ...color, c: Math.max(color.c, 0) };
  const direct = oklchToRgbUnclamped(requested);
  if (isInGamut(direct)) return direct;

  let low = 0;
  let high = requested.c;
  let result = oklchToRgbUnclamped({ ...requested, c: 0 });

  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (low + high) / 2;
    const candidate = oklchToRgbUnclamped({ ...requested, c: mid });
    if (isInGamut(candidate)) {
      result = candidate;
      low = mid;
    } else {
      high = mid;
    }
  }

  return result;
}

export function oklchToHex(color: Oklch): string {
  return rgbToHex(oklchToRgb(color));
}

/**
 * Largest chroma that still fits in sRGB at the given lightness and hue.
 *
 * Color pickers use this to express saturation as a share of what is actually
 * reachable, so the slider stays meaningful across its whole track instead of
 * flattening out wherever the gamut runs out.
 */
export function maxChromaFor(lightness: number, hue: number): number {
  const color = { l: clamp(lightness, 0, 1), c: 0, h: hue };
  let low = 0;
  let high = 0.5;

  for (let iteration = 0; iteration < 20; iteration += 1) {
    const mid = (low + high) / 2;
    if (isInGamut(oklchToRgbUnclamped({ ...color, c: mid }))) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return low;
}

export function hexToOklch(hex: string): Oklch {
  return rgbToOklch(hexToRgb(hex));
}

/** WCAG 2.1 relative luminance. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

/** WCAG 2.1 contrast ratio between two colors, from 1 to 21. */
export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(hexToRgb(foreground));
  const backgroundLuminance = relativeLuminance(hexToRgb(background));
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Minimum contrast ratios used across the theme system. */
export const CONTRAST = {
  /** WCAG AA for normal body text. */
  text: 4.5,
  /** WCAG AA for large text and non-text UI boundaries such as inputs. */
  largeText: 3,
  /** Dividers stay visible without turning into heavy rules. */
  subtleBorder: 1.5,
} as const;

/**
 * Walks lightness in one direction until the contrast target is met.
 * Returns `null` when the target is unreachable in that direction.
 */
function searchLightness(
  color: Oklch,
  background: string,
  minRatio: number,
  direction: 1 | -1,
): { hex: string; distance: number } | null {
  const step = 0.01;
  for (let distance = step; distance <= 1; distance += step) {
    const lightness = color.l + direction * distance;
    if (lightness < 0 || lightness > 1) break;
    const hex = oklchToHex({ ...color, l: lightness });
    if (contrastRatio(hex, background) >= minRatio) {
      return { hex, distance };
    }
  }
  return null;
}

/**
 * Nudges a foreground color along the lightness axis until it reaches the
 * required contrast against `background`, keeping hue and chroma so the color
 * keeps its identity. Whichever direction reaches the target with the smaller
 * perceptual shift wins; if neither does, the highest-contrast extreme is used.
 */
export function ensureContrast(
  foreground: string,
  background: string,
  minRatio: number,
): string {
  if (contrastRatio(foreground, background) >= minRatio) return foreground;

  const color = hexToOklch(foreground);
  const darker = searchLightness(color, background, minRatio, -1);
  const lighter = searchLightness(color, background, minRatio, 1);

  if (darker && lighter) {
    return darker.distance <= lighter.distance ? darker.hex : lighter.hex;
  }
  if (darker) return darker.hex;
  if (lighter) return lighter.hex;

  // Unreachable target (extremely light or dark backgrounds): fall back to the
  // extreme that maximises contrast rather than leaving the pair unreadable.
  const black = oklchToHex({ ...color, l: 0 });
  const white = oklchToHex({ ...color, l: 1 });
  return contrastRatio(black, background) >= contrastRatio(white, background)
    ? black
    : white;
}

/**
 * Picks the more readable of two candidate foregrounds by comparing measured
 * contrast ratios, then guarantees the target ratio. This avoids the common
 * "is the background lighter than 50%" heuristic, which misjudges saturated
 * mid-tone colors such as yellows and cyans.
 */
export function readableForeground(
  background: string,
  candidates: { light: string; dark: string },
  minRatio: number = CONTRAST.text,
): string {
  const lightRatio = contrastRatio(candidates.light, background);
  const darkRatio = contrastRatio(candidates.dark, background);
  const best = lightRatio >= darkRatio ? candidates.light : candidates.dark;
  return ensureContrast(best, background, minRatio);
}

/** Mixes two colors in OKLab, which keeps intermediate steps free of grey dips. */
export function mixHex(from: string, to: string, amount: number): string {
  const ratio = clamp(amount, 0, 1);
  const a = rgbToOklab(hexToRgb(from));
  const b = rgbToOklab(hexToRgb(to));
  return rgbToHex(
    oklabToRgb({
      l: a.l + (b.l - a.l) * ratio,
      a: a.a + (b.a - a.a) * ratio,
      b: a.b + (b.b - a.b) * ratio,
    }),
  );
}

/**
 * Blends `hue` toward `target` by `amount`, taking the shorter way around the
 * hue circle so a blend never sweeps through unrelated hues.
 */
export function blendHue(hue: number, target: number, amount: number): number {
  const from = normalizeHue(hue);
  const to = normalizeHue(target);
  let delta = to - from;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return normalizeHue(from + delta * clamp(amount, 0, 1));
}
