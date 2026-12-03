import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";

import type { MajazFilters, SetMajazFilterOption } from "../../types";

export function MajazActiveFilters({ filters, onChange }: { filters: MajazFilters; onChange: SetMajazFilterOption }) {
  const { t } = useTranslation();
  const chips = [
    ...filters.category.map((value) => ({ key: `category:${value}`, label: t(`medicines.categories.${value}`), remove: () => onChange("category", value, false) })),
    ...filters.dosageForm.map((value) => ({ key: `form:${value}`, label: value, remove: () => onChange("dosageForm", value, false) })),
    ...filters.type.map((value) => ({ key: `type:${value}`, label: t(`medicines.types.${value}`), remove: () => onChange("type", value, false) })),
  ];

  if (!chips.length) return null;

  return (
    <ScrollView horizontal className="grow-0 shrink-0" keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerClassName="items-center gap-2 px-4">
      {chips.map(({ key, label, remove }) => (
        <Button
          key={key}
          accessibilityLabel={t("medicines.removeFilter", { value: label })}
          className="min-h-11 max-w-52 rounded-full px-3"
          onPress={remove}
          size="sm"
          variant="secondary"
        >
          <Text numberOfLines={1} className="shrink text-xs">{label}</Text>
          <Icon as={X} size={15} />
        </Button>
      ))}
    </ScrollView>
  );
}
