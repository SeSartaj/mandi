import { useContext } from "react";

import { AppLanguageContext } from "../provider";

export function useAppLanguage() {
  const context = useContext(AppLanguageContext);
  if (!context) {
    throw new Error("useAppLanguage must be used inside AppLanguageProvider.");
  }
  return context;
}
