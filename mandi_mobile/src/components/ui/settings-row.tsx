import { ChevronRight, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

interface SettingsRowProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  accessibilityLabel: string;
  disabled?: boolean;
  onPress: () => void;
  /** Optional preview rendered before the chevron, such as color swatches. */
  trailing?: ReactNode;
  className?: string;
}

/** A tappable row in a settings list, shared so every entry looks the same. */
export function SettingsRow({
  icon,
  title,
  description,
  accessibilityLabel,
  disabled = false,
  onPress,
  trailing,
  className,
}: SettingsRowProps) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={cn(
        "min-h-20 justify-center rounded-2xl border border-border bg-card px-4 active:opacity-80",
        disabled && "opacity-50",
        className,
      )}
      disabled={disabled}
      onPress={onPress}
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-row shrink items-center gap-3">
          <View className="rounded-full bg-primary/10 p-3">
            <Icon as={icon} className="text-primary" size={22} />
          </View>
          <View className="shrink">
            <Text className="font-semibold text-card-foreground">{title}</Text>
            {description ? (
              <Text className="text-sm text-muted-foreground">
                {description}
              </Text>
            ) : null}
          </View>
        </View>

        <View className="flex-row items-center gap-3">
          {trailing}
          <Icon
            as={ChevronRight}
            className="text-muted-foreground"
            directional
            size={20}
          />
        </View>
      </View>
    </Pressable>
  );
}
