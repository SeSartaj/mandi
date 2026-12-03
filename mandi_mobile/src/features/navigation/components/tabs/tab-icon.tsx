import { Building2, ClipboardCheck, House, MessageSquareWarning, Pill } from "lucide-react-native";

import { Icon } from "@/components/ui/icon";
import Image from "@/components/ui/image";

import { TAB_BAR, type AppTab } from "../../constants";

const ICONS = { home: House, medicines: Pill, complaints: MessageSquareWarning, establishments: Building2, inspections: ClipboardCheck };

const FILLED_ICONS = {
  home: require("@/assets/navigation/home-filled.svg"),
  medicines: require("@/assets/navigation/medicines-filled.svg"),
  complaints: require("@/assets/navigation/complaints-filled.svg"),
  establishments: require("@/assets/navigation/establishments-filled.svg"),
  inspections: require("@/assets/navigation/inspections-filled.svg"),
  settings: require("@/assets/navigation/settings-filled.svg"),
};

export function TabIcon({ name, color, selected }: { name: AppTab["icon"]; color: string; selected: boolean }) {
  if (selected || name === "settings") {
    return (
      <Image
        accessible={false}
        contentFit="contain"
        source={selected ? FILLED_ICONS[name] : require("@/assets/navigation/settings.svg")}
        style={{ width: TAB_BAR.iconSize, height: TAB_BAR.iconSize }}
        tintColor={color}
      />
    );
  }

  return <Icon as={ICONS[name]} className={selected ? "text-primary" : "text-foreground"} color={color} size={TAB_BAR.iconSize} />;
}
