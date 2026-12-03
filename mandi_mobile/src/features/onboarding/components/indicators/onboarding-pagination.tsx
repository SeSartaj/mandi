import { View } from "react-native";
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { useAppTheme } from "@/features/theme";
import { useIsRTL } from "@/i18n";
import { cn } from "@/lib/utils";

const DOT_SIZE = 8;
const ACTIVE_WIDTH = 22;

/**
 * Animated pagination dots driven entirely by shared values, so they track the
 * user's finger during a swipe, not only the settled page. The drag offset is
 * physical pixels, so it is mirrored in RTL to keep dot zero (the first page)
 * aligned with the direction the pager moves.
 */
export function OnboardingPagination({
  count,
  progress,
  dragOffset,
  width,
}: {
  count: number;
  progress: SharedValue<number>;
  dragOffset: SharedValue<number>;
  width: SharedValue<number>;
}) {
  const { colors } = useAppTheme();
  const isRTL = useIsRTL();

  return (
    <View
      accessibilityElementsHidden
      aria-hidden
      className="flex-row items-center justify-center gap-2"
    >
      {Array.from({ length: count }, (_, index) => (
        <PaginationDot
          key={index}
          activeColor={colors.primary}
          dragOffset={dragOffset}
          inactiveColor={colors.border}
          index={index}
          isRTL={isRTL}
          progress={progress}
          width={width}
        />
      ))}
    </View>
  );
}

function PaginationDot({
  index,
  progress,
  dragOffset,
  width,
  isRTL,
  activeColor,
  inactiveColor,
}: {
  index: number;
  progress: SharedValue<number>;
  dragOffset: SharedValue<number>;
  width: SharedValue<number>;
  isRTL: boolean;
  activeColor: string;
  inactiveColor: string;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const sign = isRTL ? -1 : 1;
    const effective =
      width.value === 0
        ? progress.value
        : progress.value - (sign * dragOffset.value) / width.value;
    const distance = Math.abs(effective - index);

    return {
      backgroundColor: interpolateColor(
        distance,
        [0, 1],
        [activeColor, inactiveColor],
      ),
      opacity: interpolate(distance, [0, 1], [1, 0.7]),
      width: interpolate(distance, [0, 1], [ACTIVE_WIDTH, DOT_SIZE]),
    };
  });

  return (
    <Animated.View
      className={cn("rounded-full")}
      style={[{ height: DOT_SIZE }, animatedStyle]}
    />
  );
}
