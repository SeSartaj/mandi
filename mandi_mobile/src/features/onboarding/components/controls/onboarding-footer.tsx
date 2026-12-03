import { ArrowLeft, ArrowRight } from "lucide-react-native";
import { View } from "react-native";
import { useTranslation } from "react-i18next";

import { Icon } from "@/components/ui/icon";

import { OnboardingButton } from "./onboarding-button";

export function OnboardingFooter({
  isFirstSlide,
  isLastSlide,
  onBack,
  onNext,
  onComplete,
}: {
  isFirstSlide: boolean;
  isLastSlide: boolean;
  onBack: () => void;
  onNext: () => void;
  onComplete: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View className="gap-3">
      {isLastSlide ? (
        <OnboardingButton
          accessibilityLabel={t("onboarding.actions.getStarted")}
          label={t("onboarding.actions.getStarted")}
          onPress={onComplete}
        >
          <Icon
            as={ArrowRight}
            className="text-primary-foreground"
            directional
            size={20}
          />
        </OnboardingButton>
      ) : (
        <View className="flex-row gap-3">
          <OnboardingButton
            accessibilityLabel={t("onboarding.actions.back")}
            className="flex-1"
            disabled={isFirstSlide}
            label={t("onboarding.actions.back")}
            labelClassName={isFirstSlide ? "text-muted-foreground/60" : undefined}
            onPress={onBack}
            variant="secondary"
            iconPosition="leading"
          >
            {isFirstSlide ? null : (
              <Icon
                as={ArrowLeft}
                className="text-foreground"
                directional
                size={18}
              />
            )}
          </OnboardingButton>
          <OnboardingButton
            accessibilityLabel={t("onboarding.actions.next")}
            className="flex-1"
            label={t("onboarding.actions.next")}
            onPress={onNext}
          >
            <Icon
              as={ArrowRight}
              className="text-primary-foreground"
              directional
              size={18}
            />
          </OnboardingButton>
        </View>
      )}
    </View>
  );
}
