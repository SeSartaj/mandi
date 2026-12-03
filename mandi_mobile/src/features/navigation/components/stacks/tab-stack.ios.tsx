import { Stack } from "expo-router/stack";
import { useReducedMotion } from "react-native-reanimated";
import { useTranslation } from "react-i18next";

import { useAppTheme } from "@/features/theme";
import { useIsRTL } from "@/i18n/lib/direction";

import type { TabLabelKey } from "../../constants";

export function TabStack({ screen, titleKey }: { screen: string; titleKey: TabLabelKey }) {
  const { t } = useTranslation();
  const { colors, resolvedMode } = useAppTheme();
  const isRTL = useIsRTL();
  const reduceMotion = useReducedMotion();

  return (
    <Stack
      screenOptions={{
        headerTransparent: true,
        headerBlurEffect: resolvedMode === "dark" ? "systemThinMaterialDark" : "light",
        headerStyle: { backgroundColor: "transparent" },
        headerTintColor: colors.foreground,
        headerTitleStyle: { fontWeight: "600" },
        contentStyle: { backgroundColor: colors.background },
        headerShadowVisible: true,
        headerBackButtonDisplayMode: "minimal",
        animation: reduceMotion ? "fade" : isRTL ? "ios_from_left" : "ios_from_right",
        gestureDirection: "horizontal",
      }}
    >
      <Stack.Screen name={screen} options={{ title: t(titleKey) }} />
    </Stack>
  );
}
