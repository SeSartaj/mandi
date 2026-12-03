import { VariableContextProvider } from "nativewind";
import { type PropsWithChildren, useMemo } from "react";

import { toCssVariables } from "../../lib/css-variables";
import type { ThemeColors } from "../../types";

interface ThemeVariablesProviderProps {
  colors: ThemeColors;
}

/**
 * Applies an arbitrary palette to a subtree. Used by the theme preview so it
 * can render real components against the generated variables instead of
 * duplicating colors as inline styles.
 */
export function ThemeVariablesProvider({
  colors,
  children,
}: PropsWithChildren<ThemeVariablesProviderProps>) {
  const variables = useMemo(() => toCssVariables(colors), [colors]);

  return (
    <VariableContextProvider value={variables}>
      {children}
    </VariableContextProvider>
  );
}
