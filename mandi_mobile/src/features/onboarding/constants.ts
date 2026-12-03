import {
  BadgeCheck,
  Building2,
  ClipboardCheck,
  Factory,
  Megaphone,
  Pill,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  Tag,
} from "lucide-react-native";

import type { OnboardingSlide } from "./types";

/** Follows the existing `@e-afda/*` storage key convention. */
export const ONBOARDING_STORAGE_KEY = "@e-afda/onboarding";
export const ONBOARDING_COMPLETE_VALUE = "completed";

export const ONBOARDING_SLIDES: readonly OnboardingSlide[] = [
  {
    id: "welcome",
    icon: ShieldCheck,
    emphasizeIcon: false,
    titleKey: "onboarding.slides.welcome.title",
    descriptionKey: "onboarding.slides.welcome.description",
    chips: [
      { id: "pill", icon: Pill },
      { id: "search", icon: Search },
      { id: "approved", icon: BadgeCheck },
    ],
  },
  {
    id: "medicines",
    icon: Pill,
    emphasizeIcon: false,
    titleKey: "onboarding.slides.medicines.title",
    descriptionKey: "onboarding.slides.medicines.description",
    chips: [
      { id: "search", icon: Search },
      { id: "approved", icon: BadgeCheck },
      { id: "registry", icon: ClipboardCheck },
    ],
  },
  {
    id: "providers",
    icon: Store,
    emphasizeIcon: false,
    titleKey: "onboarding.slides.providers.title",
    descriptionKey: "onboarding.slides.providers.description",
    chips: [
      { id: "price", icon: Tag },
      { id: "factory", icon: Factory },
      { id: "company", icon: Building2 },
    ],
  },
  {
    id: "complaints",
    icon: Megaphone,
    emphasizeIcon: false,
    titleKey: "onboarding.slides.complaints.title",
    descriptionKey: "onboarding.slides.complaints.description",
    chips: [
      { id: "pharmacy", icon: Store },
      { id: "pill", icon: Pill },
      { id: "report", icon: ClipboardCheck },
    ],
  },
  {
    id: "getStarted",
    icon: Sparkles,
    emphasizeIcon: false,
    showAppLogo: true,
    titleKey: "onboarding.slides.getStarted.title",
    descriptionKey: "onboarding.slides.getStarted.description",
    chips: [
      { id: "shield", icon: ShieldCheck },
      { id: "pill", icon: Pill },
      { id: "megaphone", icon: Megaphone },
    ],
  },
];
