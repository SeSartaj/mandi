import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  ONBOARDING_COMPLETE_VALUE,
  ONBOARDING_STORAGE_KEY,
} from "../constants";

/**
 * A missing or unreadable record means onboarding still has to run, which is
 * the safe direction: worst case the user sees it one extra time.
 */
export async function loadOnboardingCompleted(): Promise<boolean> {
  try {
    const stored = await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY);
    return stored === ONBOARDING_COMPLETE_VALUE;
  } catch (error) {
    console.warn("[onboarding] Unable to restore the onboarding state.", error);
    return false;
  }
}

export async function saveOnboardingCompleted(): Promise<void> {
  try {
    await AsyncStorage.setItem(
      ONBOARDING_STORAGE_KEY,
      ONBOARDING_COMPLETE_VALUE,
    );
  } catch (error) {
    console.warn("[onboarding] Unable to persist the onboarding state.", error);
  }
}
