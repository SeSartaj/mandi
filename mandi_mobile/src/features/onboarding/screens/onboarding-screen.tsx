import { View, type LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useTranslation } from "react-i18next";

import { useAppLanguage } from "@/i18n";

import { OnboardingFooter } from "../components/controls/onboarding-footer";
import { OnboardingButton } from "../components/controls/onboarding-button";
import { OnboardingPagination } from "../components/indicators/onboarding-pagination";
import { OnboardingSlideView } from "../components/slides/onboarding-slide";
import { ONBOARDING_SLIDES } from "../constants";
import { useOnboardingPager } from "../hooks/use-onboarding-pager";

export function OnboardingScreen({ onComplete }: { onComplete: () => void }) {
  const { t } = useTranslation();
  const { languageInfo } = useAppLanguage();
  const {
    progress,
    dragOffset,
    activeIndex,
    isFirstSlide,
    isLastSlide,
    panGesture,
    goToNext,
    goToPrevious,
  } = useOnboardingPager(ONBOARDING_SLIDES.length, languageInfo.isRTL);
  const width = useSharedValue(0);

  const handleLayout = (event: LayoutChangeEvent) => {
    width.value = event.nativeEvent.layout.width;
  };

  return (
    <View className="flex-1 bg-background">
      <View className="flex-row items-center justify-end px-safe-offset-5 pt-safe-offset-2">
        {isLastSlide ? (
          // Keeps the header height stable once Skip disappears.
          <View className="min-h-14" />
        ) : (
          <OnboardingButton
            accessibilityHint={t("onboarding.actions.skipHint")}
            accessibilityLabel={t("onboarding.actions.skip")}
            className="min-h-14"
            label={t("onboarding.actions.skip")}
            onPress={onComplete}
            variant="ghost"
          />
        )}
      </View>

      <GestureDetector gesture={panGesture}>
        <Animated.View className="flex-1" onLayout={handleLayout}>
          {ONBOARDING_SLIDES.map((slide, index) => (
            <OnboardingSlideView
              key={slide.id}
              active={index === activeIndex}
              dragOffset={dragOffset}
              index={index}
              progress={progress}
              slide={slide}
              width={width}
            />
          ))}
        </Animated.View>
      </GestureDetector>

      <View className="gap-6 px-safe-offset-5 pb-safe-offset-8 pt-4">
        <OnboardingPagination
          count={ONBOARDING_SLIDES.length}
          dragOffset={dragOffset}
          progress={progress}
          width={width}
        />
        <OnboardingFooter
          isFirstSlide={isFirstSlide}
          isLastSlide={isLastSlide}
          onBack={goToPrevious}
          onComplete={onComplete}
          onNext={goToNext}
        />
      </View>
    </View>
  );
}
