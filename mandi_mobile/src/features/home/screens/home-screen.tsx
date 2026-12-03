import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { type Href, Link, Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { ArrowRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";

export function HomeScreen() {
  const { t } = useTranslation();
  const tabBarInset = useTabBarInset();
  const headerHeight = useHeaderHeight();

  return (
    <View className="flex-1 bg-background px-5" style={{ paddingTop: headerHeight + 32, paddingBottom: tabBarInset + 32 }}>
      <Stack.Screen options={{ title: t("common.appName") }} />
      <View className="flex-1 justify-center gap-4">
        <Text className="text-3xl font-bold text-foreground">
          {t("home.title")}
        </Text>
        <Text className="text-base leading-6 text-muted-foreground">
          {t("home.description")}
        </Text>
        <Text className="text-base leading-6 text-muted-foreground">
          {t("home.services")}
        </Text>

        <Link asChild href={"/settings" as Href}>
          <Pressable className="mt-4 min-h-14 flex-row items-center justify-center gap-3 rounded-2xl bg-primary px-5 active:opacity-80">
            <Text className="text-base font-semibold text-primary-foreground">
              {t("home.openSettings")}
            </Text>
            <Icon as={ArrowRight} className="text-primary-foreground" directional size={20} />
          </Pressable>
        </Link>
      </View>
    </View>
  );
}
