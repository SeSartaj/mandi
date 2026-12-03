import { Icon } from "@/components/ui/icon";
import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { Pressable } from "react-native";
import { useTranslation } from "react-i18next";

export function HeaderBackButton() {
  const { t } = useTranslation();

  return (
    <Pressable
      accessibilityLabel={t("common.back")}
      accessibilityRole="button"
      className="min-h-11 min-w-11 items-center justify-center rounded-full active:bg-muted"
      hitSlop={8}
      onPress={() => router.back()}
    >
      <Icon
        as={ChevronLeft}
        className="text-foreground"
        directional
        size={24}
      />
    </Pressable>
  );
}
