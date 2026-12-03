import { createContext, useContext } from "react";

import type { LayoutDirection } from "../types";

/**
 * The layout direction of the active language.
 *
 * This is deliberately separate from `I18nManager.isRTL`: `I18nManager.forceRTL`
 * only takes effect after the app restarts, so it is stale for the rest of the
 * session in which the language changed. Components that need the direction
 * right now read it from here instead.
 */
export const LayoutDirectionContext = createContext<LayoutDirection>("ltr");

export function useLayoutDirection(): LayoutDirection {
  return useContext(LayoutDirectionContext);
}

export function useIsRTL(): boolean {
  return useLayoutDirection() === "rtl";
}
