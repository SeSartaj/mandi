import { useCallback, useEffect, useRef } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import {
  APPEARANCE_FADE_MS,
  EXIT_CURVE,
  EXIT_DURATION_MS,
  EXIT_SCALE,
  LIGHT_BACKGROUND,
  LOGO_MAX_WIDTH,
  LOGO_WIDTH_RATIO,
} from "../../constants";
import { AFDA_LOGO } from "../../lib/afda-logo.generated";
import { LAUNCH_APPEARANCE } from "../../lib/launch-appearance";
import type { SplashAppearance, SplashPhase } from "../../types";
import { AfdaAnimatedLogo } from "../logo/afda-animated-logo";

const {
  background: DARK_BACKGROUND,
  entranceDuration: ENTRANCE_DURATION,
  reducedMotionFade: REDUCED_FADE,
  glass: {
    beam: { track: BEAM_TRACK },
  },
} = AFDA_LOGO;

/*
 * Whether motion is reduced is decided once, below, and each branch then plays
 * exactly what it means to. Leaving Reanimated's own system check on as well
 * would skip the gentle fades that reduced motion is supposed to keep.
 */
const reduceMotion = ReduceMotion.Never;

interface AnimatedSplashOverlayProps {
  phase: Exclude<SplashPhase, "hidden">;
  /** Light or dark, following the app's theme. */
  appearance: SplashAppearance;
  /** The overlay has a frame on screen; the native splash can go. */
  onReady: () => void;
  /** The entrance has played to its end. */
  onEntranceEnd: () => void;
  /** The dissolve is over; the overlay can be unmounted. */
  onExitEnd: () => void;
}

/**
 * The animated splash, drawn over the whole app.
 *
 * It only *performs* the lifecycle: `phase` says where things stand and the
 * callbacks report what has finished. Deciding when to move on is the
 * provider's job, so there is no timing logic here beyond the animations
 * themselves.
 *
 * All motion lives in shared values on the UI thread. However busy the
 * JavaScript thread gets while the app boots underneath, the entrance and the
 * looping highlight keep their frame rate.
 */
export function AnimatedSplashOverlay({
  phase,
  appearance,
  onReady,
  onEntranceEnd,
  onExitEnd,
}: AnimatedSplashOverlayProps) {
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const logoWidth = Math.min(
    Math.min(width, height) * LOGO_WIDTH_RATIO,
    LOGO_MAX_WIDTH,
  );

  // Under reduced motion the timeline starts at its end: the finished logo.
  const clock = useSharedValue(reducedMotion ? ENTRANCE_DURATION : 0);
  const beam = useSharedValue(0);
  const reveal = useSharedValue(reducedMotion ? 0 : 1);
  const exit = useSharedValue(0);
  // Starts as dark as the native splash that is still covering the overlay,
  // so taking that splash away never changes what is on screen.
  const darkness = useSharedValue(LAUNCH_APPEARANCE === "dark" ? 1 : 0);

  /* ------------------------- first frame on screen ----------------------- */

  const reported = useRef(false);
  const frames = useRef<number[]>([]);

  const handleLayout = useCallback(() => {
    if (reported.current) return;
    reported.current = true;
    // Layout is known before the views are painted. Two frames later the
    // overlay is certainly on screen, so nothing shows through when the
    // native splash is taken away.
    frames.current.push(
      requestAnimationFrame(() => {
        frames.current.push(requestAnimationFrame(onReady));
      }),
    );
  }, [onReady]);

  /* ------------------------------- entrance ------------------------------ */

  const started = phase !== "preparing";

  useEffect(() => {
    if (!started) return;

    if (reducedMotion) {
      // The source's own reduced-motion rule: no movement, the logo fades in.
      reveal.set(
        withTiming(
          1,
          {
            duration: REDUCED_FADE.duration,
            easing: REDUCED_FADE.curve
              ? Easing.bezier(...REDUCED_FADE.curve)
              : Easing.linear,
            reduceMotion,
          },
          (finished) => {
            if (finished) scheduleOnRN(onEntranceEnd);
          },
        ),
      );
      return;
    }

    // One linear clock drives every element, so the pieces cannot drift and
    // "the entrance is over" is the completion of an actual animation.
    clock.set(
      withTiming(
        ENTRANCE_DURATION,
        { duration: ENTRANCE_DURATION, easing: Easing.linear, reduceMotion },
        (finished) => {
          if (finished) scheduleOnRN(onEntranceEnd);
        },
      ),
    );

    // The highlight loop is independent of everything else: it starts on the
    // source's schedule and simply keeps going while the app gets ready.
    beam.set(
      withDelay(
        BEAM_TRACK.delay,
        withRepeat(
          withTiming(1, {
            duration: BEAM_TRACK.duration,
            easing: Easing.linear,
            reduceMotion,
          }),
          -1,
          false,
          undefined,
          reduceMotion,
        ),
        reduceMotion,
      ),
    );
  }, [beam, clock, onEntranceEnd, reducedMotion, reveal, started]);

  /* ------------------------------ appearance ----------------------------- */

  // The native splash can only follow the device, while the overlay follows
  // the theme chosen in the app. When the two differ the background eases
  // across once the native splash is gone, before any of the logo has drawn.
  useEffect(() => {
    if (!started) return;
    darkness.set(
      withTiming(appearance === "dark" ? 1 : 0, {
        duration: APPEARANCE_FADE_MS,
        easing: Easing.bezier(...EXIT_CURVE),
        reduceMotion,
      }),
    );
  }, [appearance, darkness, started]);

  /* --------------------------------- exit -------------------------------- */

  const exiting = phase === "exiting";

  useEffect(() => {
    if (!exiting) return;
    exit.set(
      withTiming(
        1,
        {
          duration: EXIT_DURATION_MS,
          easing: Easing.bezier(...EXIT_CURVE),
          reduceMotion,
        },
        () => {
          // Reported even if interrupted: the overlay must never linger.
          scheduleOnRN(onExitEnd);
        },
      ),
    );
  }, [exit, exiting, onExitEnd]);

  /* ------------------------------- teardown ------------------------------ */

  useEffect(() => {
    const pendingFrames = frames.current;
    return () => {
      pendingFrames.forEach(cancelAnimationFrame);
      cancelAnimation(clock);
      cancelAnimation(beam);
      cancelAnimation(reveal);
      cancelAnimation(exit);
      cancelAnimation(darkness);
    };
  }, [beam, clock, darkness, exit, reveal]);

  /* -------------------------------- styles ------------------------------- */

  // Fading the whole overlay as one image is a true crossfade: the app, which
  // is already rendered underneath, shows through by exactly as much as the
  // splash has faded.
  const overlayStyle = useAnimatedStyle(() => ({ opacity: 1 - exit.get() }));
  const darkStyle = useAnimatedStyle(() => ({ opacity: darkness.get() }));

  const exitScale = reducedMotion ? 1 : EXIT_SCALE;
  const logoStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + (exitScale - 1) * exit.get() }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden
      aria-hidden
      className="absolute inset-0 items-center justify-center"
      // Composites the layers into one image before applying the fade, so
      // overlapping pieces of the logo do not show through each other.
      needsOffscreenAlphaCompositing
      onLayout={handleLayout}
      // Blocks the app until the dissolve starts, then lets touches through.
      pointerEvents={exiting ? "none" : "auto"}
      style={[{ backgroundColor: LIGHT_BACKGROUND }, overlayStyle]}
    >
      {/* The dark background is a layer over the light one, so moving between
          the two is a change of opacity and nothing is repainted. */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: DARK_BACKGROUND },
          darkStyle,
        ]}
      />
      <Animated.View style={logoStyle}>
        <AfdaAnimatedLogo
          appearance={appearance}
          beam={beam}
          clock={clock}
          darkness={darkness}
          highlight={!reducedMotion}
          reveal={reveal}
          width={logoWidth}
        />
      </Animated.View>
    </Animated.View>
  );
}
