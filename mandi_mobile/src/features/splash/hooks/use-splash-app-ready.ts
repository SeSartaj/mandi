import { useContext, useEffect } from "react";

import { SplashReadyContext } from "../lib/splash-context";

/**
 * Tells the splash that the first usable screen is in place underneath it.
 *
 * Pass `true` once everything the first screen depends on has resolved and
 * that screen is the one being rendered. The report is sent two frames later,
 * after the screen has actually been committed and painted, so the splash
 * never dissolves onto an empty or half-built view. If `ready` goes back to
 * `false` in the meantime (a redirect is still settling, say) the pending
 * report is dropped.
 */
export function useSplashAppReady(ready: boolean): void {
  const reportAppReady = useContext(SplashReadyContext);

  useEffect(() => {
    if (!ready) return;

    let painted = 0;
    const committed = requestAnimationFrame(() => {
      painted = requestAnimationFrame(reportAppReady);
    });

    return () => {
      cancelAnimationFrame(committed);
      cancelAnimationFrame(painted);
    };
  }, [ready, reportAppReady]);
}
