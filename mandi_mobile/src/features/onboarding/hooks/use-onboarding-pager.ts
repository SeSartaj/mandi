import { useCallback, useState } from "react";
import { Gesture, type LegacyPanGesture } from "react-native-gesture-handler";
import {
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

const SLIDE_TIMING = {
  duration: 300,
  easing: Easing.out(Easing.cubic),
} as const;

const SNAP_TIMING = { duration: 220 } as const;

/** Distance (px) that commits a swipe to the adjacent slide. */
const SWIPE_COMMIT_PX = 56;
/** Fling velocity (px/s) that commits a swipe regardless of distance. */
const SWIPE_COMMIT_VELOCITY = 500;
/** Resistance applied when dragging beyond the first/last slide. */
const EDGE_RESISTANCE = 0.3;

export interface OnboardingPager {
  /** Settled page index, expressed as a shared value so worklets can read it. */
  progress: SharedValue<number>;
  /** In-progress pan offset, in physical pixels (left drag is negative). */
  dragOffset: SharedValue<number>;
  /** Settled index mirrored to React state for labels and button states. */
  activeIndex: number;
  slideCount: number;
  isFirstSlide: boolean;
  isLastSlide: boolean;
  /** Pan gesture driving the pager; attach it with `GestureDetector`. */
  panGesture: LegacyPanGesture;
  animateToIndex: (index: number) => void;
  goToNext: () => void;
  goToPrevious: () => void;
}

export function useOnboardingPager(
  slideCount: number,
  isRTL: boolean,
): OnboardingPager {
  const progress = useSharedValue(0);
  const dragOffset = useSharedValue(0);
  const [activeIndex, setActiveIndex] = useState(0);

  const animateToIndex = useCallback(
    (index: number) => {
      const nextIndex = Math.round(
        Math.max(0, Math.min(index, slideCount - 1)),
      );
      // eslint-disable-next-line react-hooks/immutability -- shared values are external UI-thread state, written by design (same idiom the theme provider uses for Appearance).
      progress.value = withTiming(nextIndex, SLIDE_TIMING);
      setActiveIndex(nextIndex);
    },
    [progress, slideCount],
  );

  const commitIndex = useCallback(
    (index: number) => {
      setActiveIndex(index);
    },
    [],
  );

  const panGesture = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .onUpdate((event) => {
      // Forward travel is negative in LTR and positive in RTL.
      const forwardPx = isRTL ? event.translationX : -event.translationX;
      const atFirstEdge = progress.value <= 0 && forwardPx < 0;
      const atLastEdge = progress.value >= slideCount - 1 && forwardPx > 0;

      dragOffset.value =
        atFirstEdge || atLastEdge
          ? event.translationX * EDGE_RESISTANCE
          : event.translationX;
    })
    .onEnd((event) => {
      const forwardPx = isRTL ? event.translationX : -event.translationX;
      const forwardVelocity = isRTL ? event.velocityX : -event.velocityX;
      const currentIndex = Math.round(progress.value);

      let targetIndex = currentIndex;
      if (
        forwardPx > SWIPE_COMMIT_PX ||
        forwardVelocity > SWIPE_COMMIT_VELOCITY
      ) {
        targetIndex = currentIndex + 1;
      } else if (
        forwardPx < -SWIPE_COMMIT_PX ||
        forwardVelocity < -SWIPE_COMMIT_VELOCITY
      ) {
        targetIndex = currentIndex - 1;
      }
      targetIndex = Math.max(0, Math.min(targetIndex, slideCount - 1));

      /* eslint-disable react-hooks/immutability -- UI-thread worklet; see above. */
      dragOffset.value = withTiming(0, SNAP_TIMING);
      progress.value = withTiming(targetIndex, SLIDE_TIMING);
      /* eslint-enable react-hooks/immutability */
      runOnJS(commitIndex)(targetIndex);
    });

  return {
    progress,
    dragOffset,
    activeIndex,
    slideCount,
    isFirstSlide: activeIndex === 0,
    isLastSlide: activeIndex === slideCount - 1,
    panGesture,
    animateToIndex,
    goToNext: () => animateToIndex(activeIndex + 1),
    goToPrevious: () => animateToIndex(activeIndex - 1),
  };
}
