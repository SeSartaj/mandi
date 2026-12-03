import type { SplashEvent, SplashState } from "../types";

/**
 * The splash lifecycle as a pure state machine.
 *
 * The overlay may only leave when two independent things are true: its
 * entrance animation has finished, and the app underneath is ready to be seen.
 * They can arrive in either order, so both are recorded here and the dissolve
 * starts on whichever comes second. Nothing is ever timed against the other.
 */

export const INITIAL_SPLASH_STATE: SplashState = {
  phase: "preparing",
  released: false,
};

export function splashReducer(
  state: SplashState,
  event: SplashEvent,
): SplashState {
  switch (event.type) {
    case "OVERLAY_READY":
      return state.phase === "preparing"
        ? { ...state, phase: "entering" }
        : state;

    case "ENTRANCE_FINISHED":
      if (state.phase !== "entering") return state;
      // A released app dissolves straight away; otherwise the finished logo
      // holds, with only its highlight still moving.
      return { ...state, phase: state.released ? "exiting" : "holding" };

    case "APP_READY":
    case "WATCHDOG_EXPIRED":
      if (state.released) return state;
      if (state.phase === "holding") return { phase: "exiting", released: true };
      // Without a first frame of its own the overlay has nothing to dissolve
      // from, so a watchdog that fires this early just gets out of the way.
      if (state.phase === "preparing" && event.type === "WATCHDOG_EXPIRED") {
        return { phase: "hidden", released: true };
      }
      // Still entering: remember it and let the entrance finish undisturbed.
      return { ...state, released: true };

    case "EXIT_FINISHED":
      return state.phase === "exiting" ? { ...state, phase: "hidden" } : state;
  }
}
