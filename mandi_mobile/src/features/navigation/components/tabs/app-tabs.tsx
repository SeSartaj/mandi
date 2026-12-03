import { BlurTargetView } from "expo-blur";
import { Tabs } from "expo-router";
import { createRef, useState, type ComponentRef } from "react";
import type { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useAppTheme } from "@/features/theme";

import { APP_TABS, TAB_BAR } from "../../constants";
import { TabBarInsetContext } from "../../lib/tab-bar-inset-context";
import type { TabBlurTarget } from "../../types";
import { FloatingTabBar } from "./floating-tab-bar";

/** Android and web use the Figma capsule; iOS resolves app-tabs.ios.tsx. */
export function AppTabs() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [barHeight, setBarHeight] = useState(
    TAB_BAR.itemMinHeight + TAB_BAR.padding * 2 + 16 + insets.bottom,
  );
  const [blurTargets] = useState(() => new Map<string, TabBlurTarget>(
    APP_TABS.map((tab) => [tab.name, createRef<ComponentRef<typeof View>>()]),
  ));

  return (
    <TabBarInsetContext.Provider value={barHeight}>
      <Tabs
        backBehavior="initialRoute"
        screenOptions={{
          headerShown: false,
          animation: "none",
          lazy: true,
          freezeOnBlur: true,
          sceneStyle: { backgroundColor: colors.background },
        }}
        screenLayout={({ children, route }) => (
          <BlurTargetView
            ref={blurTargets.get(route.name)}
            style={{ flex: 1, backgroundColor: colors.background }}
          >
            {children}
          </BlurTargetView>
        )}
        tabBar={(props) => (
          <FloatingTabBar
            {...props}
            blurTarget={blurTargets.get(props.state.routes[props.state.index].name)}
            onHeightChange={setBarHeight}
          />
        )}
      >
        {APP_TABS.map((tab) => (
          <Tabs.Screen key={tab.name} name={tab.name} options={{ title: t(tab.labelKey) }} />
        ))}
      </Tabs>
    </TabBarInsetContext.Provider>
  );
}
