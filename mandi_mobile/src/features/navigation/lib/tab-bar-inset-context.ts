import { createContext, useContext } from "react";

/** Custom tabs overlay content; native iOS tabs handle their own scroll insets. */
export const TabBarInsetContext = createContext(0);

export function useTabBarInset(): number {
  return useContext(TabBarInsetContext);
}
