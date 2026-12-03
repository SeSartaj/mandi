import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import i18n, { changeLanguage, use as loadModule } from "i18next";
import { I18nManager, Platform } from "react-native";
import { initReactI18next } from "react-i18next";

import {
  DEFAULT_LANGUAGE,
  getLanguageInfo,
  i18nOptions,
  isLanguageCode,
  LANGUAGE_STORAGE_KEY
} from "./config";
import type { LanguageCode, LayoutDirection } from "./types";

export interface I18nBootstrapResult {
  language: LanguageCode;
}

let bootstrapPromise: Promise<I18nBootstrapResult> | undefined;

export function getDeviceLanguage(): LanguageCode {
  const languageCode = getLocales()[0]?.languageCode?.toLowerCase();
  return isLanguageCode(languageCode) ? languageCode : DEFAULT_LANGUAGE;
}

async function getInitialLanguage(): Promise<LanguageCode> {
  try {
    const savedLanguage = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguageCode(savedLanguage)) {
      return savedLanguage;
    }
  } catch (error) {
    console.warn("[i18n] Unable to restore the saved language.", error);
  }

  return getDeviceLanguage();
}

function setWebDirection(direction: LayoutDirection) {
  if (Platform.OS === "web" && typeof document !== "undefined") {
    document.documentElement.dir = direction;
    document.documentElement.lang = i18n.resolvedLanguage ?? DEFAULT_LANGUAGE;
  }
}

export function synchronizeLayoutDirection(language: LanguageCode): void {
  const { direction, isRTL } = getLanguageInfo(language);
  setWebDirection(direction);

  if (Platform.OS === "web") return;

  I18nManager.allowRTL(true);
  I18nManager.swapLeftAndRightInRTL(true);
  if (I18nManager.isRTL !== isRTL) I18nManager.forceRTL(isRTL);
}

async function doBootstrap(): Promise<I18nBootstrapResult> {
  const language = await getInitialLanguage();

  if (!i18n.isInitialized) {
    await loadModule(initReactI18next).init({
      ...i18nOptions,
      lng: language
    });
  } else if (i18n.resolvedLanguage !== language) {
    await changeLanguage(language);
  }

  synchronizeLayoutDirection(language);
  return { language };
}

export function initializeI18n(): Promise<I18nBootstrapResult> {
  bootstrapPromise ??= doBootstrap();
  return bootstrapPromise;
}

export { i18n };
