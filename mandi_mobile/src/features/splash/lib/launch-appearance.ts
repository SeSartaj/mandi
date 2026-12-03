import { Appearance } from "react-native";

import type { SplashAppearance } from "../types";

/**
 * The device's appearance when the app started: the one the native splash is
 * drawn in.
 *
 * It is read while the module loads, which is before the theme provider
 * restores the user's choice and overrides `Appearance` with it. Asking later
 * would return the app's theme instead of the device's.
 */
export const LAUNCH_APPEARANCE: SplashAppearance =
  Appearance.getColorScheme() === "dark" ? "dark" : "light";
