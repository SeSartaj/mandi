import { type Href, router, Stack } from "expo-router";
import { Languages, Palette } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useTranslation } from "react-i18next";

import { LanguageSelectorModal, useAppLanguage } from "@/i18n";
import {
  MODE_LABEL_KEYS,
  THEME_LABEL_KEYS,
  useAppTheme,
} from "@/features/theme";
import { SettingsRow } from "@/components/ui/settings-row";
import { Text } from "@/components/ui/text";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";
import { useScrollHeaderInset } from "@/features/navigation/hooks/use-scroll-header-inset";
import { useAuth } from "@/features/auth/hooks/use-auth";

export function SettingsScreen() {
  const { t } = useTranslation();
  const { session, signOut } = useAuth();
  const tabBarInset = useTabBarInset();
  const headerInset = useScrollHeaderInset();
  const { languageInfo, isChanging } = useAppLanguage();
  const { mode, themeName } = useAppTheme();
  const [selectorVisible, setSelectorVisible] = useState(false);

  const themeSummary = t("settings.appearance.current", {
    theme: t(THEME_LABEL_KEYS[themeName]),
    mode: t(MODE_LABEL_KEYS[mode]),
  });

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: t("settings.title") }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5"
        contentContainerStyle={{ paddingTop: headerInset + 24, paddingBottom: tabBarInset + 24 }}
      >
        <View className="gap-2">
          <Text className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {t("settings.general")}
          </Text>
          <Text className="text-base leading-6 text-muted-foreground">
            {t("settings.description")}
          </Text>
        </View>

        <View className="gap-3">
          <View className="gap-1 rounded-2xl border border-border bg-card p-4">
            <Text className="font-semibold text-card-foreground">{session?.user.display_name || session?.user.email}</Text>
            {session?.user.position ? <Text className="text-sm text-muted-foreground">{session.user.position}</Text> : null}
          </View>
          <SettingsRow
            accessibilityLabel={t("accessibility.openLanguageSelector")}
            description={languageInfo.nativeName}
            disabled={isChanging}
            icon={Languages}
            onPress={() => setSelectorVisible(true)}
            title={t("settings.language.title")}
          />

          <SettingsRow
            accessibilityLabel={t("accessibility.openThemeSettings")}
            description={themeSummary}
            icon={Palette}
            onPress={() => router.push("/theme" as Href)}
            title={t("settings.appearance.title")}
            trailing={
              <View className="flex-row items-center gap-1.5">
                <View className="size-5 rounded-full bg-primary" />
                <View className="size-5 rounded-full bg-accent" />
                <View className="size-5 rounded-full border border-border bg-secondary" />
              </View>
            }
          />
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => void signOut()}
          className="h-12 items-center justify-center rounded-xl border border-border bg-card active:opacity-80"
        >
          <Text className="font-semibold text-card-foreground">{t("mandi.signOut")}</Text>
        </Pressable>

      </ScrollView>

      <LanguageSelectorModal
        onClose={() => setSelectorVisible(false)}
        visible={selectorVisible}
      />
    </View>
  );
}
