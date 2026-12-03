import type { InitOptions } from "i18next";

import type { LanguageCode, LanguageInfo } from "./types";
import en from "./locales/en.json";
import fa from "./locales/fa.json";
import ps from "./locales/ps.json";

export const DEFAULT_LANGUAGE: LanguageCode = "en";
export const LANGUAGE_STORAGE_KEY = "@e-afda/language";

export const SUPPORTED_LANGUAGES = [
  {
    code: "en",
    direction: "ltr",
    isRTL: false,
    label: "English",
    nativeName: "English"
  },
  {
    code: "fa",
    direction: "rtl",
    isRTL: true,
    label: "Dari",
    nativeName: "دری"
  },
  {
    code: "ps",
    direction: "rtl",
    isRTL: true,
    label: "Pashto",
    nativeName: "پښتو"
  }
] as const satisfies readonly LanguageInfo[];

export const resources = {
  en: { translation: en },
  fa: { translation: fa },
  ps: { translation: ps }
} as const;

export const i18nOptions: InitOptions = {
  resources,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: SUPPORTED_LANGUAGES.map(({ code }) => code),
  nonExplicitSupportedLngs: true,
  load: "languageOnly",
  defaultNS: "translation",
  ns: ["translation"],
  returnNull: false,
  returnEmptyString: false,
  saveMissing: __DEV__,
  missingKeyHandler: (_languages, _namespace, key) => {
    if (__DEV__) {
      console.warn(`[i18n] Missing translation: ${key}`);
    }
  },
  interpolation: {
    escapeValue: false
  },
  react: {
    useSuspense: false
  }
};

export function isLanguageCode(value: unknown): value is LanguageCode {
  return SUPPORTED_LANGUAGES.some(({ code }) => code === value);
}

export function getLanguageInfo(code: LanguageCode): LanguageInfo {
  return SUPPORTED_LANGUAGES.find((language) => language.code === code)!;
}
