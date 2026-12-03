import { Stack } from "expo-router";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppearanceSettings } from "@/features/theme/components/forms/appearance-settings";
import { Text } from "@/components/ui/text";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";
import { useScrollHeaderInset } from "@/features/navigation/hooks/use-scroll-header-inset";

export function ThemeScreen() {
  const { t } = useTranslation();
  const tabBarInset = useTabBarInset();
  const headerInset = useScrollHeaderInset();

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: t("settings.appearance.title") }} />
      <KeyboardAvoidingView
        behavior={Platform.select({ ios: "padding", default: undefined })}
        className="flex-1"
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-6 px-5"
          contentContainerStyle={{ paddingTop: headerInset + 16, paddingBottom: tabBarInset + 32 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text className="text-sm leading-6 text-muted-foreground">
            {t("settings.appearance.description")}
          </Text>
          <AppearanceSettings />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
