import { ChevronDown, Funnel, Search, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";

import type { MajazFilterSection, MajazFilters, SetMajazFilterOption } from "../../types";
import { MajazActiveFilters } from "./majaz-active-filters";

type MajazSearchProps = {
  search: string;
  onSearchChange: (search: string) => void;
  onClearSearch: () => void;
  onSubmitSearch: () => void;
  filters: MajazFilters;
  onResetFilters: () => void;
  onChangeFilter: SetMajazFilterOption;
  filtersOpen: boolean;
  onOpenFilters: (section: MajazFilterSection) => void;
};

export function MajazSearch({
  search, onSearchChange, onClearSearch, onSubmitSearch, filters, onResetFilters, onChangeFilter, filtersOpen, onOpenFilters,
}: MajazSearchProps) {
  const { t } = useTranslation();
  const hasFilters = Object.values(filters).some((options) => options.length > 0);
  const quickFilters = [
    { key: "category", label: t("medicines.shortCategory") },
    { key: "dosageForm", label: t("medicines.details.dosageForm") },
    { key: "type", label: t("medicines.shortType") },
  ] as const;

  return (
    <View className="gap-2.5 border-b border-border bg-background pb-2 pt-1">
      <View className="min-h-11 flex-row items-center gap-1 px-3">
        <View className="w-11" />
        <View className="min-w-0 flex-1 items-center">
          <Text accessibilityRole="header" className="text-center text-lg font-bold leading-6">
            {t("medicines.title")}
          </Text>
        </View>
        <Button
          accessibilityLabel={t("medicines.filters")}
          accessibilityState={{ expanded: filtersOpen, selected: hasFilters }}
          className="size-11 rounded-full"
          onPress={() => onOpenFilters("all")}
          size="icon"
          variant="ghost"
        >
          <Icon as={Funnel} className={hasFilters ? "text-primary" : "text-foreground"} size={20} />
          {hasFilters && <View className="absolute end-2 top-2 size-2 rounded-full bg-primary" />}
        </Button>
      </View>

      <View className="mx-4 min-w-0 flex-row items-center rounded-full bg-muted ps-3.5">
        <Icon as={Search} className="text-muted-foreground" size={17} />
        <Input
          accessibilityLabel={t("medicines.search")}
          autoCapitalize="none"
          autoCorrect={false}
          className="h-11 w-auto flex-1 border-0 bg-transparent px-4 text-sm shadow-none dark:bg-transparent"
          maxLength={120}
          onChangeText={onSearchChange}
          onSubmitEditing={onSubmitSearch}
          placeholder={t("medicines.search")}
          returnKeyType="search"
          submitBehavior="submit"
          value={search}
        />
        {!!search && (
          <Button accessibilityLabel={t("medicines.clearSearch")} className="size-11 rounded-full" onPress={onClearSearch} size="icon" variant="ghost">
            <Icon as={X} size={17} />
          </Button>
        )}
      </View>

      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerClassName="items-center gap-2 px-4">
        <Button
          accessibilityState={{ selected: !hasFilters }}
          className="h-11 rounded-full px-4"
          onPress={onResetFilters}
          size="sm"
          variant={hasFilters ? "outline" : "default"}
        >
          <Text>{t("medicines.all")}</Text>
        </Button>
        {quickFilters.map(({ key, label }) => (
          <Button
            key={key}
            accessibilityLabel={label}
            accessibilityState={{ selected: filters[key].length > 0 }}
            className="h-11 max-w-48 rounded-full px-3"
            onPress={() => onOpenFilters(key)}
            size="sm"
            variant={filters[key].length ? "secondary" : "outline"}
          >
            <Text numberOfLines={1} className="shrink text-xs">{label}</Text>
            <Icon as={ChevronDown} size={13} />
          </Button>
        ))}
      </ScrollView>
      <MajazActiveFilters filters={filters} onChange={onChangeFilter} />
    </View>
  );
}
