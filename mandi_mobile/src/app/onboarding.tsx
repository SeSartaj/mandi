import { router, Stack } from "expo-router";
import { useCallback } from "react";

import { useOnboardingStatus } from "@/features/onboarding/hooks/use-onboarding-status";
import { OnboardingScreen } from "@/features/onboarding/screens/onboarding-screen";

export default function OnboardingRoute() {
  const { completeOnboarding } = useOnboardingStatus();

  const handleComplete = useCallback(() => {
    void completeOnboarding().finally(() => {
      // Replaces the route so the back gesture cannot return to onboarding.
      router.replace("/");
    });
  }, [completeOnboarding]);

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
      <OnboardingScreen onComplete={handleComplete} />
    </>
  );
}
