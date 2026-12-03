import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";

import {
  loadOnboardingCompleted,
  saveOnboardingCompleted,
} from "../api/onboarding-storage";

export interface OnboardingStatus {
  /** `null` while the persisted flag is still being read from storage. */
  hasCompletedOnboarding: boolean | null;
  /** Persist + mark onboarding complete so the guard stops redirecting to it. */
  completeOnboarding: () => Promise<void>;
}

const OnboardingStatusContext = createContext<OnboardingStatus | null>(null);

export function OnboardingStatusProvider({ children }: PropsWithChildren) {
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<
    boolean | null
  >(null);

  useEffect(() => {
    let active = true;
    void loadOnboardingCompleted().then((completed) => {
      if (active) setHasCompletedOnboarding(completed);
    });
    return () => {
      active = false;
    };
  }, []);

  const completeOnboarding = useCallback(async () => {
    await saveOnboardingCompleted();
    setHasCompletedOnboarding(true);
  }, []);

  return (
    <OnboardingStatusContext.Provider
      value={{ hasCompletedOnboarding, completeOnboarding }}
    >
      {children}
    </OnboardingStatusContext.Provider>
  );
}

export function useOnboardingStatus(): OnboardingStatus {
  const context = useContext(OnboardingStatusContext);
  if (!context) {
    throw new Error(
      "useOnboardingStatus must be used inside OnboardingStatusProvider.",
    );
  }
  return context;
}
