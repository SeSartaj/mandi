import type { LucideIcon } from "lucide-react-native";

export type OnboardingSlideId =
  | "welcome"
  | "medicines"
  | "providers"
  | "complaints"
  | "getStarted";

/** A small floating accent card around the slide's central artwork. */
export interface OnboardingChip {
  id: string;
  icon: LucideIcon;
}

export interface OnboardingSlide {
  id: OnboardingSlideId;
  icon: LucideIcon;
  /**
   * Brand moments (welcome / get started) render the icon on a solid primary
   * badge; informational slides keep it on a neutral card.
   */
  emphasizeIcon: boolean;
  /** Renders the app logo in the badge instead of `icon`. */
  showAppLogo?: boolean;
  titleKey: `onboarding.slides.${OnboardingSlideId}.title`;
  descriptionKey: `onboarding.slides.${OnboardingSlideId}.description`;
  chips: readonly OnboardingChip[];
}
