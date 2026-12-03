import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { Icon } from "@/components/ui/icon";
import { useIsRTL } from "@/i18n";
import { cn } from "@/lib/utils";

import type { OnboardingChip } from "../../types";

/**
 * Floating accent card. `factor` controls how strongly the chip drifts against
 * the page direction, which produces a subtle parallax while swiping.
 */
export function OnboardingIllustrationChip({
  chip,
  className,
  emphasized,
  index,
  factor,
  active,
  progress,
  dragOffset,
  width,
  style,
}: {
  chip: OnboardingChip;
  className: string;
  /** On brand slides the chips sit on the primary badge and invert their colors. */
  emphasized: boolean;
  index: number;
  factor: number;
  /** Whether this chip's slide is the settled one. */
  active: boolean;
  progress: SharedValue<number>;
  dragOffset: SharedValue<number>;
  width: SharedValue<number>;
  style?: StyleProp<ViewStyle>;
}) {
  const isRTL = useIsRTL();

  const animatedStyle = useAnimatedStyle(() => {
    const sign = isRTL ? -1 : 1;
    const effective =
      width.value === 0
        ? index - progress.value
        : index - progress.value + (sign * dragOffset.value) / width.value;

    return {
      opacity: interpolate(Math.abs(effective), [0, 0.75], [1, 0]),
      transform: [
        { translateX: -sign * effective * width.value * factor * 0.5 },
        {
          translateY: withTiming(active ? 0 : 10, { duration: 240 }),
        },
        { scale: withTiming(active ? 1 : 0.88, { duration: 240 }) },
      ],
    };
  });

  return (
    <Animated.View
      aria-hidden
      className={cn(
        "absolute size-12 items-center justify-center rounded-2xl border",
        emphasized
          ? "border-primary-foreground/30 bg-primary-foreground/15"
          : "border-border bg-card",
        className,
      )}
      style={[animatedStyle, style]}
    >
      <Icon
        as={chip.icon}
        className={emphasized ? "text-primary-foreground" : "text-primary"}
        size={22}
      />
    </Animated.View>
  );
}
