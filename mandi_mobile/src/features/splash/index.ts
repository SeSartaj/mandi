/*
 * Only the provider and the readiness hook are public. The overlay and the
 * logo carry the compiled artwork with them, so they are reached through the
 * provider and stay out of bundles that render no splash.
 */
export * from "./hooks/use-splash-app-ready";
export * from "./provider";
export type { SplashAppearance } from "./types";
