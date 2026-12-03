import { Check } from "lucide-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";

import { THEME_LABEL_KEYS } from "../../constants";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "../../hooks/use-app-theme";
import { generateThemePalette } from "../../lib/generate-theme";
import { ThemeVariablesProvider } from "../preview/theme-variables-provider";
import {
  isPredefinedThemeName,
  PREDEFINED_THEME_PALETTES,
  THEME_NAMES,
} from "../../lib/themes";

export function ThemePaletteSelector() {
  const { t } = useTranslation();
  const { themeName, setThemeName, baseColor, resolvedMode } = useAppTheme();

  const customPalette = useMemo(
    () => generateThemePalette(baseColor),
    [baseColor],
  );

  return (
    <View
      accessibilityLabel={t("settings.appearance.palette.title")}
      accessibilityRole="radiogroup"
      className="flex-row flex-wrap gap-3"
    >
      {THEME_NAMES.map((name) => {
        const selected = name === themeName;
        const palette = isPredefinedThemeName(name)
          ? PREDEFINED_THEME_PALETTES[name]
          : customPalette;
        const label = t(THEME_LABEL_KEYS[name]);

        return (
          <Pressable
            accessibilityLabel={label}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, selected }}
            className={`min-h-20 grow basis-[46%] justify-between gap-3 rounded-2xl border p-3 active:opacity-70 ${
              selected ? "border-primary bg-primary/10" : "border-border bg-card"
            }`}
            key={name}
            onPress={() => setThemeName(name)}
          >
            <ThemeVariablesProvider colors={palette[resolvedMode]}>
              <View className="flex-row gap-1.5">
                <View className="h-6 flex-1 rounded-md bg-primary" />
                <View className="h-6 flex-1 rounded-md bg-accent" />
                <View className="h-6 flex-1 rounded-md bg-secondary" />
                <View className="h-6 flex-1 rounded-md border border-border bg-background" />
              </View>
            </ThemeVariablesProvider>

            <View className="flex-row items-center justify-between gap-2">
              <Text
                className="shrink text-sm font-semibold text-card-foreground"
                numberOfLines={1}
              >
                {label}
              </Text>
              {selected ? (
                <View className="rounded-full bg-primary p-1">
                  <Icon
                    as={Check}
                    className="text-primary-foreground"
                    size={12}
                  />
                </View>
              ) : (
                <View className="size-5 rounded-full border-2 border-muted-foreground/40" />
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
