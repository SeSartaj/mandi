const { getDefaultConfig } = require("expo/metro-config");
const { withNativewind } = require("nativewind/metro");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

/*
 * Runtime theme variables must survive compilation: without this list the
 * NativeWind compiler folds single-definition custom properties straight into
 * the stylesheet, and `VariableContextProvider` would have nothing to override.
 *
 * Source of truth: `src/features/theme/lib/css-variables.ts`. `npm run verify:theme` fails
 * if the two lists drift apart.
 */
module.exports = withNativewind(config, {
  inlineVariables: {
    exclude: [
      "--background",
      "--foreground",
      "--surface",
      "--surface-foreground",
      "--card",
      "--card-foreground",
      "--popover",
      "--popover-foreground",
      "--primary",
      "--primary-foreground",
      "--secondary",
      "--secondary-foreground",
      "--accent",
      "--accent-foreground",
      "--muted",
      "--muted-foreground",
      "--border",
      "--input",
      "--ring",
      "--destructive",
      "--destructive-foreground",
      "--success",
      "--success-foreground",
      "--warning",
      "--warning-foreground",
      "--info",
      "--info-foreground",
      "--overlay",
      "--chart-1",
      "--chart-2",
      "--chart-3",
      "--chart-4",
      "--chart-5",
      "--sidebar",
      "--sidebar-foreground",
      "--sidebar-primary",
      "--sidebar-primary-foreground",
      "--sidebar-accent",
      "--sidebar-accent-foreground",
      "--sidebar-border",
      "--sidebar-ring",
    ],
  },
});
