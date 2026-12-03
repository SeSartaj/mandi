import { createContext } from "react";

/**
 * Tells the splash that the first usable screen is rendered underneath it.
 *
 * The default does nothing, which is exactly right on platforms where the
 * provider renders no splash at all.
 */
export const SplashReadyContext = createContext<() => void>(() => {});
