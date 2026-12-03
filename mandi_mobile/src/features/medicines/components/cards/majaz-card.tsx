import { CircleSlash, Droplet, FlaskConical, Layers, Pill, PillBottle, Tag } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";

import type { MajazItem } from "../../types";

export function MajazCard({ item }: { item: MajazItem }) {
  const { t } = useTranslation();
  const dosageForm = item.dosage_form?.trim();
  const formIcon = dosageForm && /tablet/i.test(dosageForm) ? CircleSlash
    : dosageForm && /syrup|suspension|solution|drops/i.test(dosageForm) ? PillBottle : Pill;
  const atcCode = item.who_atc_code?.trim();
  const metrics = [
    { label: t("medicines.details.strength"), value: item.strength?.trim(), icon: FlaskConical },
    { label: t("medicines.details.volume"), value: item.volume?.trim(), icon: Droplet },
    { label: t("medicines.shortCategory"), value: t(`medicines.categories.${item.category}`), icon: Layers },
  ];

  return (
    <View className="mb-2 gap-2 rounded-2xl border border-border bg-card p-3">
      <View className="flex-row items-start gap-2.5">
        <View className="size-10 items-center justify-center rounded-xl bg-primary/10">
          <Icon as={formIcon} className="text-primary" size={21} />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-base font-bold leading-5 text-card-foreground">
            {item.generic_name?.trim() || t("medicines.unnamed")}
          </Text>
          {!!dosageForm && (
            <View className="self-start rounded-full bg-primary/10 px-2 py-0.5">
              <Text className="text-xs font-semibold text-primary">{dosageForm}</Text>
            </View>
          )}
        </View>
        {!!item.type && (
          <View className="max-w-[31%] rounded-full bg-secondary px-2 py-1">
            <Text className="text-center text-xs font-semibold text-secondary-foreground">{t(`medicines.types.${item.type}`)}</Text>
          </View>
        )}
      </View>
      <View className="flex-row border-t border-border pt-2">
        {metrics.map(({ label, value, icon }, index) => (
          <View key={label} className={`min-w-0 flex-1 flex-row items-start gap-1.5 ${index ? "border-s border-border ps-2" : ""}`}>
            <Icon as={icon} className="mt-0.5 text-primary" size={14} />
            <View className="min-w-0 flex-1 pe-1">
              <Text className="text-xs leading-4 text-muted-foreground">{label}</Text>
              <Text accessibilityLabel={value || t("medicines.notAvailable")} className="text-sm font-semibold leading-5 text-card-foreground">
                {value || "—"}
              </Text>
            </View>
          </View>
        ))}
      </View>
      {!!atcCode && (
        <View className="flex-row items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5">
          <Icon as={Tag} className="text-primary" size={14} />
          <Text className="min-w-0 flex-1 text-xs font-medium text-card-foreground">
            {t("medicines.atcCode", { code: atcCode })}
          </Text>
        </View>
      )}
    </View>
  );
}
