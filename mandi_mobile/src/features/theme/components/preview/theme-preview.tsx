import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { Text } from "@/components/ui/text";
import { ThemeVariablesProvider } from "./theme-variables-provider";
import type { ThemeColors } from "../../types";

interface ThemePreviewProps {
  colors: ThemeColors;
}

/**
 * Renders a miniature screen with the supplied palette. Everything inside uses
 * the same semantic utilities as the real UI, so the preview is driven by the
 * generated variables rather than by a second, hand-written color list.
 */
export function ThemePreview({ colors }: ThemePreviewProps) {
  const { t } = useTranslation();

  return (
    <ThemeVariablesProvider colors={colors}>
      <View
        accessibilityLabel={t("settings.appearance.preview.title")}
        className="gap-4 overflow-hidden rounded-2xl border border-border bg-background p-4"
      >
        <View className="gap-1">
          <Text className="text-lg font-bold text-foreground">
            {t("settings.appearance.preview.heading")}
          </Text>
          <Text className="text-sm leading-5 text-foreground">
            {t("settings.appearance.preview.body")}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {t("settings.appearance.preview.muted")}
          </Text>
        </View>

        <View className="gap-3 rounded-xl border border-border bg-card p-3">
          <View className="flex-row gap-2">
            <View className="min-h-11 flex-1 items-center justify-center rounded-lg bg-primary px-3">
              <Text
                className="text-sm font-semibold text-primary-foreground"
                numberOfLines={1}
              >
                {t("settings.appearance.preview.primaryAction")}
              </Text>
            </View>
            <View className="min-h-11 flex-1 items-center justify-center rounded-lg bg-secondary px-3">
              <Text
                className="text-sm font-semibold text-secondary-foreground"
                numberOfLines={1}
              >
                {t("settings.appearance.preview.secondaryAction")}
              </Text>
            </View>
          </View>

          <View className="min-h-11 justify-center rounded-lg border border-input bg-background px-3">
            <Text className="text-sm text-muted-foreground">
              {t("settings.appearance.preview.inputPlaceholder")}
            </Text>
          </View>
        </View>

        <View className="min-h-11 flex-row items-center gap-3 rounded-xl bg-surface px-3">
          <View className="size-3 rounded-full bg-accent" />
          <Text className="shrink text-sm text-surface-foreground">
            {t("settings.appearance.preview.surface")}
          </Text>
        </View>

        <View className="h-px bg-border" />

        <View className="flex-row flex-wrap gap-2">
          <View className="rounded-full bg-success px-3 py-1.5">
            <Text className="text-xs font-semibold text-success-foreground">
              {t("settings.appearance.preview.success")}
            </Text>
          </View>
          <View className="rounded-full bg-warning px-3 py-1.5">
            <Text className="text-xs font-semibold text-warning-foreground">
              {t("settings.appearance.preview.warning")}
            </Text>
          </View>
          <View className="rounded-full bg-destructive px-3 py-1.5">
            <Text className="text-xs font-semibold text-destructive-foreground">
              {t("settings.appearance.preview.destructive")}
            </Text>
          </View>
          <View className="rounded-full bg-info px-3 py-1.5">
            <Text className="text-xs font-semibold text-info-foreground">
              {t("settings.appearance.preview.info")}
            </Text>
          </View>
        </View>
      </View>
    </ThemeVariablesProvider>
  );
}
