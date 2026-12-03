import type { LucideIcon } from "lucide-react-native";
import { ScrollView, View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";
import { useScrollHeaderInset } from "@/features/navigation/hooks/use-scroll-header-inset";

export function SectionIntroduction({ title, description, icon }: {
  title: string;
  description: string;
  icon: LucideIcon;
}) {
  const tabBarInset = useTabBarInset();
  const headerInset = useScrollHeaderInset();
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="grow justify-center gap-5 px-6"
      contentContainerStyle={{ paddingTop: headerInset + 40, paddingBottom: tabBarInset + 40 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <View className="size-16 items-center justify-center self-center rounded-3xl bg-primary/10">
        <Icon as={icon} className="text-primary" size={30} />
      </View>
      <Text className="text-center text-2xl font-bold">{title}</Text>
      <Text className="text-center text-base leading-7 text-muted-foreground">{description}</Text>
    </ScrollView>
  );
}
