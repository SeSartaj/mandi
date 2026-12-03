// This entry point also supports the workspace's Expo SDK 57 copy.
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { useTranslation } from "react-i18next";

import { useAppTheme } from "@/features/theme";

import { APP_TABS } from "../../constants";

export function AppTabs() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();

  return (
    <NativeTabs
      backBehavior="initialRoute"
      tintColor={colors.primary}
      iconColor={{ default: colors.foreground, selected: colors.primary }}
      labelStyle={{
        default: { color: colors.foreground, fontSize: 10, fontWeight: "500" },
        selected: { color: colors.primary, fontSize: 10, fontWeight: "700" },
      }}
      minimizeBehavior="never"
    >
      {APP_TABS.map((tab) => (
        <NativeTabs.Trigger name={tab.name} key={tab.name}>
          <NativeTabs.Trigger.Icon sf={tab.sf} />
          <NativeTabs.Trigger.Label>{t(tab.labelKey)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
