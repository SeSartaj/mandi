import type { CubicBezier } from "./types";

/*
 * Everything about the logo itself (artwork, colors, timings) is compiled from
 * `assets/icons/afda-logo-animated.svg` into `lib/afda-logo.generated.ts`.
 * These are the few values the SVG does not describe: how big the logo is on
 * screen and how the splash leaves.
 */

/**
 * Share of the shorter window side the logo spans. Deliberately small: about
 * the size the emblem had on the static splash this replaces (roughly 110 dp
 * on a phone). Raise both values together for a larger logo.
 */
export const LOGO_WIDTH_RATIO = 0.3;

/** Keeps the logo from growing on tablets. */
export const LOGO_MAX_WIDTH = 128;

/**
 * Background of the light splash. The dark splash uses the SVG's own
 * background, which is the look the artwork was designed on.
 *
 * Both have to equal the native splash colors in `app.json`, or the hand-over
 * from the native splash would flash; `npm run verify:splash` checks them.
 */
export const LIGHT_BACKGROUND = "#FFFFFF";

/**
 * Cross-fade between the two looks. It only ever plays when the theme chosen
 * in the app differs from the device appearance the native splash was drawn
 * in, and then right at the start, before any of the logo is on screen.
 */
export const APPEARANCE_FADE_MS = 240;

/** The dissolve into the app. */
export const EXIT_DURATION_MS = 500;
export const EXIT_SCALE = 1.04;
/** Symmetric ease-in-out; the same curve the logo's own reveals use. */
export const EXIT_CURVE: CubicBezier = [0.65, 0, 0.35, 1];

/**
 * Fade-in of the layer that clips the glass highlight, starting the moment the
 * artwork is complete. It has to be opaque before the highlight first reaches
 * the artwork; `npm run verify:splash` checks that it is.
 */
export const GLASS_COVER_FADE_MS = 50;

/**
 * Longest the splash waits for the app before showing whatever is underneath.
 * Every startup task already settles on its own (the slowest, theme hydration,
 * gives up after 3 s), so this only matters if something hangs outright.
 */
export const STARTUP_WATCHDOG_MS = 10_000;
