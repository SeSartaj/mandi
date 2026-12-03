import en from "./locales/en.json";

export type LanguageCode = "en" | "fa" | "ps";
export type LayoutDirection = "ltr" | "rtl";
export type TranslationResources = typeof en;

export interface LanguageInfo {
  code: LanguageCode;
  direction: LayoutDirection;
  isRTL: boolean;
  label: string;
  nativeName: string;
}

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    returnNull: false;
    resources: {
      translation: TranslationResources;
    };
  }
}
