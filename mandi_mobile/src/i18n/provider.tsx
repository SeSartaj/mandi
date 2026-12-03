import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useState
} from "react";
import { I18nextProvider } from "react-i18next";

import { AppLoadingScreen } from "./components/feedback/app-loading-screen";
import {
  DEFAULT_LANGUAGE,
  getLanguageInfo,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES
} from "./config";
import { i18n, initializeI18n, synchronizeLayoutDirection } from "./runtime";
import { LayoutDirectionContext } from "./lib/direction";
import type { LanguageCode, LanguageInfo } from "./types";

interface AppLanguageContextValue {
  language: LanguageCode;
  languageInfo: LanguageInfo;
  isRTL: boolean;
  supportedLanguages: readonly LanguageInfo[];
  changeLanguage: (language: LanguageCode) => Promise<void>;
  isLoading: boolean;
  isChanging: boolean;
}

export const AppLanguageContext = createContext<AppLanguageContextValue | null>(null);

export function AppLanguageProvider({ children }: PropsWithChildren) {
  const [language, setLanguage] = useState<LanguageCode>(DEFAULT_LANGUAGE);
  const [isLoading, setIsLoading] = useState(true);
  const [isChanging, setIsChanging] = useState(false);

  useEffect(() => {
    let mounted = true;

    void initializeI18n()
      .then((result) => {
        if (!mounted) return;
        setLanguage(result.language);
        setIsLoading(false);
      })
      .catch((error) => {
        console.error("[i18n] Initialization failed; continuing in English.", error);
        if (mounted) {
          setLanguage(DEFAULT_LANGUAGE);
          setIsLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  const changeLanguage = useCallback(
    async (nextLanguage: LanguageCode) => {
      if (nextLanguage === language || isChanging) return;
      setIsChanging(true);

      try {
        // Persist first so the new language survives a direction-change reload.
        await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, nextLanguage);
        await i18n.changeLanguage(nextLanguage);
        setLanguage(nextLanguage);

        synchronizeLayoutDirection(nextLanguage);
        setIsChanging(false);
      } catch (error) {
        setIsChanging(false);
        console.error("[i18n] Unable to change language.", error);
        throw error;
      }
    },
    [isChanging, language]
  );

  const value = useMemo<AppLanguageContextValue>(() => {
    const languageInfo = getLanguageInfo(language);
    return {
      language,
      languageInfo,
      isRTL: languageInfo.isRTL,
      supportedLanguages: SUPPORTED_LANGUAGES,
      changeLanguage,
      isLoading,
      isChanging
    };
  }, [changeLanguage, isChanging, isLoading, language]);

  return (
    <I18nextProvider i18n={i18n}>
      <AppLanguageContext.Provider value={value}>
        <LayoutDirectionContext.Provider value={value.languageInfo.direction}>
          {isLoading ? <AppLoadingScreen /> : children}
        </LayoutDirectionContext.Provider>
      </AppLanguageContext.Provider>
    </I18nextProvider>
  );
}
