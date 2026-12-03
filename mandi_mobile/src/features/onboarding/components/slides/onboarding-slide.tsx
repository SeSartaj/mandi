import { useTranslation } from "react-i18next";
import Animated, {
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { Text } from "@/components/ui/text";
import { useIsRTL } from "@/i18n";

import { OnboardingIllustration } from "../illustrations/onboarding-illustration";
import type { OnboardingSlide } from "../../types";

/**
 * A single onboarding page. Slides are laid out in physical pixels, so the
 * container is never direction-mirrored: the swipe direction alone decides
 * whether the sequence runs left-to-right or right-to-left. In RTL the page
 * axis is flipped (`sign`), so the next slide rests off-screen to the left
 * and travels with the finger instead of against it.
 */
export function OnboardingSlideView({
  slide,
  index,
  active,
  progress,
  dragOffset,
  width,
}: {
  slide: OnboardingSlide;
  index: number;
  active: boolean;
  progress: SharedValue<number>;
  dragOffset: SharedValue<number>;
  width: SharedValue<number>;
}) {
  const { t } = useTranslation();
  const isRTL = useIsRTL();

  const containerStyle = useAnimatedStyle(() => {
    const sign = isRTL ? -1 : 1;
    return {
      width: width.value,
      transform: [
        {
          translateX:
            sign * (index * width.value - progress.value * width.value) +
            dragOffset.value,
        },
      ],
    };
  });

  const contentStyle = useAnimatedStyle(() => {
    const sign = isRTL ? -1 : 1;
    const effective =
      width.value === 0
        ? index - progress.value
        : index - progress.value + (sign * dragOffset.value) / width.value;

    return {
      opacity: interpolate(Math.abs(effective), [0, 0.6, 1], [1, 0.3, 0]),
      transform: [{ translateY: interpolate(Math.abs(effective), [0, 1], [0, 14]) }],
    };
  });

  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      className="absolute inset-y-0 inset-s-0 flex-1 justify-center gap-6 px-safe-offset-5"
      importantForAccessibility={active ? "yes" : "no-hide-descendants"}
      style={containerStyle}
    >
      <OnboardingIllustration
        active={active}
        dragOffset={dragOffset}
        index={index}
        progress={progress}
        slide={slide}
        width={width}
      />

      <Animated.View className="gap-3" style={contentStyle}>
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold leading-9 text-foreground"
        >
          {t(slide.titleKey)}
        </Text>
        <Text className="text-base leading-7 text-muted-foreground">
          {t(slide.descriptionKey)}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}
