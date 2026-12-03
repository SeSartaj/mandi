import { View } from "react-native";
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { Icon } from "@/components/ui/icon";
import { useAppTheme } from "@/features/theme";
import { useIsRTL } from "@/i18n";
import { cn } from "@/lib/utils";

import type { OnboardingSlide } from "../../types";
import { OnboardingIllustrationChip } from "./onboarding-illustration-chip";
import Image from "@/components/ui/image";

/** Bundled app icon, shown on the final brand slide. */
const APP_LOGO = require("@/assets/icons/adaptive-icon.png");

/**
 * Placeholder artwork built from the app's icon set. When branded
 * illustrations become available, swap this component's body for them and keep
 * the slide definitions untouched.
 *
 * Chips are positioned with physical `left` values and never mirrored, so the
 * composition stays identical in LTR and RTL.
 */
export function OnboardingIllustration({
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
  const { colors } = useAppTheme();
  const isRTL = useIsRTL();

  const containerStyle = useAnimatedStyle(() => {
    const sign = isRTL ? -1 : 1;
    const effective =
      width.value === 0
        ? index - progress.value
        : index - progress.value + (sign * dragOffset.value) / width.value;

    return {
      opacity: interpolate(Math.abs(effective), [0, 1], [1, 0.45]),
      transform: [
        { scale: interpolate(Math.abs(effective), [0, 1], [1, 0.92]) },
      ],
    };
  });

  const badgeStyle = useAnimatedStyle(() => ({
    transform: [
      {
        rotate: `${interpolate(
          index - progress.value,
          [-1, 0, 1],
          [-6, 0, 6],
        )}deg`,
      },
      { scale: withTiming(active ? 1 : 0.94, { duration: 240 }) },
    ],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    backgroundColor: withTiming(
      slide.emphasizeIcon
        ? interpolateColor(
            Math.min(Math.abs(index - progress.value), 1),
            [0, 1],
            [colors.primary, colors.card],
          )
        : colors.secondary,
      { duration: 240 },
    ),
  }));

  const emphasized = slide.emphasizeIcon;

  return (
    <Animated.View
      accessibilityElementsHidden
      aria-hidden
      className="items-center justify-center"
      style={containerStyle}
    >
      <View className="relative h-64 w-72 max-w-full items-center justify-center">
        {/* Decorative rings behind the badge. */}
        <View className="absolute size-60 rounded-full border border-muted" />
        <View className="absolute size-44 rounded-full border border-muted" />

        <Animated.View
          className={cn(
            "size-36 items-center justify-center rounded-full border",
            emphasized
              ? "border-primary-foreground/20"
              : "border-border bg-card",
          )}
          style={[badgeStyle, backdropStyle]}
        >
          {slide.showAppLogo ? (
            <Image
              accessibilityIgnoresInvertColors
              contentFit="contain"
              source={APP_LOGO}
              className="size-66"
              // style={{ height: 88, width: 88 }}
            />
          ) : (
            <Icon
              as={slide.icon}
              className={
                emphasized ? "text-primary-foreground" : "text-primary"
              }
              size={64}
              strokeWidth={1.6}
            />
          )}
        </Animated.View>

        {slide.chips.map((chip, chipIndex) => (
          <OnboardingIllustrationChip
            key={`${slide.id}-${chip.id}`}
            active={active}
            chip={chip}
            className={
              chipIndex === 0
                ? "left-4 top-8"
                : chipIndex === 1
                  ? "right-0 top-16"
                  : "bottom-2 left-10"
            }
            dragOffset={dragOffset}
            emphasized={emphasized}
            factor={0.35 + chipIndex * 0.2}
            index={index}
            progress={progress}
            width={width}
          />
        ))}
      </View>
    </Animated.View>
  );
}
