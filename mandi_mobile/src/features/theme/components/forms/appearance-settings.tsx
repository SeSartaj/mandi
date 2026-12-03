import { Moon, Sun } from "lucide-react-native";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";

import { BaseColorPicker } from "../controls/base-color-picker";
import { ThemeModeSelector } from "./theme-mode-selector";
import { ThemePaletteSelector } from "./theme-palette-selector";
import { ThemePreview } from "../preview/theme-preview";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "../../hooks/use-app-theme";
import { generateThemePalette } from "../../lib/generate-theme";
import type { ResolvedThemeMode, ThemePalette } from "../../types";

const PREVIEW_MODES = [
  { mode: "light", icon: Sun, labelKey: "settings.appearance.preview.light" },
  { mode: "dark", icon: Moon, labelKey: "settings.appearance.preview.dark" },
] as const;

function SectionHeading({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <View className="gap-1">
      <Text className="text-base font-semibold text-foreground">{title}</Text>
      {description ? (
        <Text className="text-sm leading-5 text-muted-foreground">
          {description}
        </Text>
      ) : null}
    </View>
  );
}

export function AppearanceSettings() {
  const { t } = useTranslation();
  const {
    baseColor,
    darkColors,
    generateCustomTheme,
    lightColors,
    resetCustomTheme,
    resolvedMode,
    themeName,
  } = useAppTheme();

  const isCustom = themeName === "custom";

  // The picker edits a draft so dragging a slider stays smooth; the draft is
  // committed to the provider when the interaction settles.
  const [draftColor, setDraftColor] = useState(baseColor);
  const [previewMode, setPreviewMode] =
    useState<ResolvedThemeMode>(resolvedMode);

  useEffect(() => {
    setDraftColor(baseColor);
  }, [baseColor]);

  useEffect(() => {
    setPreviewMode(resolvedMode);
  }, [resolvedMode]);

  // Regenerating at a lower priority keeps the sliders responsive while the
  // preview catches up.
  const deferredDraftColor = useDeferredValue(draftColor);

  const previewPalette = useMemo<ThemePalette>(
    () =>
      isCustom
        ? generateThemePalette(deferredDraftColor)
        : { light: lightColors, dark: darkColors },
    [darkColors, deferredDraftColor, isCustom, lightColors],
  );

  return (
    <View className="gap-8">
      <View className="gap-3">
        <SectionHeading
          description={t("settings.appearance.mode.hint")}
          title={t("settings.appearance.mode.title")}
        />
        <ThemeModeSelector />
      </View>

      <View className="gap-3">
        <SectionHeading
          description={t("settings.appearance.palette.description")}
          title={t("settings.appearance.palette.title")}
        />
        <ThemePaletteSelector />
      </View>

      {isCustom ? (
        <View className="gap-5 rounded-2xl border border-border bg-card p-4">
          <SectionHeading
            description={t("settings.appearance.custom.description")}
            title={t("settings.appearance.custom.title")}
          />
          <BaseColorPicker
            onChange={setDraftColor}
            onCommit={generateCustomTheme}
            onReset={resetCustomTheme}
            value={draftColor}
          />
        </View>
      ) : null}

      <View className="gap-3">
        <View className="flex-row items-center justify-between gap-3">
          <SectionHeading title={t("settings.appearance.preview.title")} />
          <View
            accessibilityLabel={t("settings.appearance.preview.title")}
            accessibilityRole="radiogroup"
            className="flex-row gap-1 rounded-xl border border-border bg-surface p-1"
          >
            {PREVIEW_MODES.map(({ mode, icon, labelKey }) => {
              const selected = previewMode === mode;
              return (
                <Pressable
                  accessibilityLabel={t(labelKey)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, selected }}
                  className={`min-h-11 min-w-11 items-center justify-center rounded-lg px-3 active:opacity-70 ${
                    selected ? "bg-primary" : "bg-transparent"
                  }`}
                  key={mode}
                  onPress={() => setPreviewMode(mode)}
                >
                  <Icon
                    as={icon}
                    className={
                      selected
                        ? "text-primary-foreground"
                        : "text-muted-foreground"
                    }
                    size={18}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>

        <ThemePreview colors={previewPalette[previewMode]} />
      </View>
    </View>
  );
}
