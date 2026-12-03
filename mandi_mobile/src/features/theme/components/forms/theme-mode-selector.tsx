import { Moon, Smartphone, Sun } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";

import { MODE_LABEL_KEYS } from "../../constants";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "../../hooks/use-app-theme";
import { THEME_MODES } from "../../lib/themes";

const MODE_ICONS = {
  system: Smartphone,
  light: Sun,
  dark: Moon,
} as const;

export function ThemeModeSelector() {
  const { t } = useTranslation();
  const { mode, setMode } = useAppTheme();

  return (
    <View
      accessibilityLabel={t("settings.appearance.mode.title")}
      accessibilityRole="radiogroup"
      className="flex-row gap-2 rounded-2xl border border-border bg-surface p-1.5"
    >
      {THEME_MODES.map((item) => {
        const selected = item === mode;
        const label = t(MODE_LABEL_KEYS[item]);

        return (
          <Pressable
            accessibilityLabel={label}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, selected }}
            className={`min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-xl px-2 py-2 active:opacity-70 ${
              selected ? "bg-primary" : "bg-transparent"
            }`}
            key={item}
            onPress={() => setMode(item)}
          >
            <Icon
              as={MODE_ICONS[item]}
              className={
                selected ? "text-primary-foreground" : "text-muted-foreground"
              }
              size={18}
            />
            <Text
              className={`text-sm font-semibold ${
                selected ? "text-primary-foreground" : "text-muted-foreground"
              }`}
              numberOfLines={1}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
