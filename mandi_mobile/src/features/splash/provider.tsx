import * as SplashScreen from "expo-splash-screen";
import {
  type PropsWithChildren,
  useCallback,
  useEffect,
  useReducer,
} from "react";

import { AnimatedSplashOverlay } from "./components/overlay/animated-splash-overlay";
import { STARTUP_WATCHDOG_MS } from "./constants";
import { SplashReadyContext } from "./lib/splash-context";
import { INITIAL_SPLASH_STATE, splashReducer } from "./lib/splash-phase";
import type { SplashAppearance } from "./types";

function hideNativeSplash() {
  try {
    SplashScreen.hide();
  } catch (error) {
    console.warn("[splash] Unable to hide the native splash screen.", error);
  }
}

/**
 * Owns the launch sequence: native splash, animated splash, app.
 *
 * The app tree renders as `children` from the very first commit and boots
 * underneath the overlay, which is why nothing here waits on a timer. The
 * overlay leaves once its entrance has finished *and* the app has reported
 * that its first screen is ready (`useSplashAppReady`), in whichever order
 * those happen.
 *
 * Mount this once, as high as the theme allows: the splash is light or dark
 * with the app's theme, so it needs the restored theme and nothing else. All
 * other startup work then happens underneath it.
 */
export function SplashProvider({
  appearance,
  children,
}: PropsWithChildren<{
  /** The app's resolved theme mode. */
  appearance: SplashAppearance;
}>) {
  const [{ phase, released }, dispatch] = useReducer(
    splashReducer,
    INITIAL_SPLASH_STATE,
  );

  const reportAppReady = useCallback(
    () => dispatch({ type: "APP_READY" }),
    [],
  );
  const handleOverlayReady = useCallback(
    () => dispatch({ type: "OVERLAY_READY" }),
    [],
  );
  const handleEntranceEnd = useCallback(
    () => dispatch({ type: "ENTRANCE_FINISHED" }),
    [],
  );
  const handleExitEnd = useCallback(
    () => dispatch({ type: "EXIT_FINISHED" }),
    [],
  );

  // The overlay starts out as nothing but the background the native splash is
  // showing. Swapping one for the other once the overlay has a frame on screen
  // is therefore invisible.
  const nativeSplashNeeded = phase === "preparing";
  useEffect(() => {
    if (!nativeSplashNeeded) hideNativeSplash();
  }, [nativeSplashNeeded]);

  // A safety net, not a schedule: startup that never reports ready must not
  // strand the user on the logo. Whatever the app is showing underneath (its
  // own loading or error state) is more useful than that.
  useEffect(() => {
    if (released) return;
    const timer = setTimeout(() => {
      console.warn(
        `[splash] The app did not report ready within ${STARTUP_WATCHDOG_MS} ms; revealing it as it is.`,
      );
      dispatch({ type: "WATCHDOG_EXPIRED" });
    }, STARTUP_WATCHDOG_MS);
    return () => clearTimeout(timer);
  }, [released]);

  return (
    <SplashReadyContext.Provider value={reportAppReady}>
      {children}
      {phase === "hidden" ? null : (
        <AnimatedSplashOverlay
          appearance={appearance}
          onEntranceEnd={handleEntranceEnd}
          onExitEnd={handleExitEnd}
          onReady={handleOverlayReady}
          phase={phase}
        />
      )}
    </SplashReadyContext.Provider>
  );
}
