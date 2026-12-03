import type { PropsWithChildren } from "react";

import type { SplashAppearance } from "./types";

/**
 * The web build has no native splash to take over from, and an overlay would
 * only hold back a page that is already rendered. The app is shown directly;
 * the readiness hook simply has nothing to report to.
 */
export function SplashProvider({
  children,
}: PropsWithChildren<{ appearance: SplashAppearance }>) {
  return children;
}
