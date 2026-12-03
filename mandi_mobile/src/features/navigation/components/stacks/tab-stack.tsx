import { BlurTargetView } from "expo-blur";
import { Stack } from "expo-router/stack";
import { createRef, useState, type ComponentRef } from "react";
import type { View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useTranslation } from "react-i18next";

import { useAppTheme } from "@/features/theme";
import { useIsRTL } from "@/i18n/lib/direction";

import type { TabLabelKey } from "../../constants";
import type { TabBlurTarget } from "../../types";
import { HeaderBlurBackground } from "./header-blur-background";

function createHeaderTargets() {
  const targets = new Map<string, TabBlurTarget>();
  return (routeKey: string): TabBlurTarget => {
    let target = targets.get(routeKey);
    if (!target) {
      target = createRef<ComponentRef<typeof View>>();
      targets.set(routeKey, target);
    }
    return target;
  };
}

export function TabStack({ screen, titleKey, headerShown = true }: {
  screen: string;
  titleKey: TabLabelKey;
  headerShown?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const isRTL = useIsRTL();
  const reduceMotion = useReducedMotion();
  const [getHeaderTarget] = useState(createHeaderTargets);
  const [readyRoutes, setReadyRoutes] = useState(() => new Set<string>());

  return (
    <Stack
      screenOptions={({ route }) => ({
        headerTransparent: true,
        headerStyle: { backgroundColor: "transparent" },
        headerBackground: () => (
          <HeaderBlurBackground
            target={getHeaderTarget(route.key ?? route.name)}
            ready={readyRoutes.has(route.key ?? route.name)}
          />
        ),
        headerTintColor: colors.foreground,
        headerTitleStyle: { fontWeight: "600" },
        contentStyle: { backgroundColor: colors.background },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: "minimal",
        animation: reduceMotion ? "fade" : isRTL ? "ios_from_left" : "ios_from_right",
        gestureDirection: "horizontal",
      })}
      screenLayout={({ children, route }) => (
        <BlurTargetView
          ref={getHeaderTarget(route.key)}
          style={{ flex: 1 }}
          onLayout={() => setReadyRoutes((current) => {
            if (current.has(route.key)) return current;
            const next = new Set(current);
            next.add(route.key);
            return next;
          })}
        >
          {children}
        </BlurTargetView>
      )}
    >
      <Stack.Screen name={screen} options={{ title: t(titleKey), headerShown }} />
    </Stack>
  );
}
