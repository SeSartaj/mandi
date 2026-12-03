import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { DraggableBottomSheet } from "@/components/ui/draggable-bottom-sheet";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { dismissKeyboard, KeyboardScrollView } from "@/components/ui/keyboard-screen";
import { Text } from "@/components/ui/text";

import { getMajazDosageForms } from "../../api/majaz";
import { MAJAZ_CATEGORIES, MAJAZ_TYPES } from "../../constants";
import { medicineKeys } from "../../feature-keys";
import type { MajazFilterSection, MajazFilters, SetMajazFilterOption } from "../../types";
import { MajazActiveFilters } from "../forms/majaz-active-filters";

type MajazFilterSheetProps = {
  isPresented: boolean;
  section: MajazFilterSection;
  filters: MajazFilters;
  onChange: SetMajazFilterOption;
  onReset: () => void;
  onDismiss: () => void;
};

export function MajazFilterSheet({ isPresented, section, filters, onChange, onReset, onDismiss }: MajazFilterSheetProps) {
  const { t } = useTranslation();
  const showAll = section === "all";
  const showDosageForm = showAll || section === "dosageForm";
  const labels = {
    all: t("medicines.filters"),
    category: t("medicines.category"),
    dosageForm: t("medicines.details.dosageForm"),
    type: t("medicines.type"),
  };
  const forms = useQuery({
    queryKey: medicineKeys.majazDosageForms,
    queryFn: ({ signal }) => getMajazDosageForms(signal),
    enabled: isPresented && showDosageForm,
  });

  return (
    <DraggableBottomSheet avoidKeyboard={showDosageForm} isPresented={isPresented} onDismiss={onDismiss} testID="majaz-filter-sheet">
      <View className="w-full max-w-2xl flex-1 self-center">
        <View className="flex-row items-center gap-3 px-5 pb-2 pt-3">
          <Text accessibilityRole="header" className="flex-1 text-2xl font-bold text-card-foreground">
            {labels[section]}
          </Text>
          <Button accessibilityLabel={t("common.close")} className="size-11 rounded-full" onPress={() => void dismissKeyboard().then(onDismiss)} size="icon" variant="ghost">
            <Icon as={X} size={20} />
          </Button>
        </View>

        <MajazActiveFilters filters={filters} onChange={onChange} />

        <KeyboardScrollView
          bottomOffset={16}
          className="flex-1"
          contentContainerClassName="gap-5 px-5 py-3"
          contentInsetAdjustmentBehavior="never"
          enabled={showDosageForm}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {(showAll || section === "category") && <FilterGroup
            label={labels.category}
            showLabel={showAll}
            selectedValues={filters.category}
            options={MAJAZ_CATEGORIES}
            getLabel={(value) => t(`medicines.categories.${value}`)}
            onSelect={(category, selected) => onChange("category", category, selected)}
          />}
          {showDosageForm && (
            <View className="gap-2">
              <DosageFormGroup
                label={labels.dosageForm}
                showLabel={showAll}
                selectedValues={filters.dosageForm}
                options={forms.data ?? []}
                onSelect={(dosageForm, selected) => onChange("dosageForm", dosageForm, selected)}
              />
              {forms.isPending && !forms.isError && (
                <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">{t("medicines.loadingDosageForms")}</Text>
              )}
              {forms.isError && (
                <Button className="min-h-11 self-start" onPress={() => void forms.refetch()} size="sm" variant="outline">
                  <Text>{t("medicines.retryDosageForms")}</Text>
                </Button>
              )}
            </View>
          )}
          {(showAll || section === "type") && <FilterGroup
            label={labels.type}
            showLabel={showAll}
            selectedValues={filters.type}
            options={MAJAZ_TYPES}
            getLabel={(value) => t(`medicines.types.${value}`)}
            onSelect={(type, selected) => onChange("type", type, selected)}
          />}
        </KeyboardScrollView>

        <View className="flex-row flex-wrap gap-3 border-t border-border px-5 py-3">
          <Button className="min-h-12 rounded-xl" onPress={onReset} variant="outline">
            <Text>{t("medicines.resetFilters")}</Text>
          </Button>
          <Button className="min-h-12 flex-1 rounded-xl" onPress={() => void dismissKeyboard().then(onDismiss)}>
            <Text>{t("medicines.doneFilters")}</Text>
          </Button>
        </View>
      </View>
    </DraggableBottomSheet>
  );
}

const DOSAGE_FORM_PAGE_SIZE = 24;

function DosageFormGroup({ label, showLabel, selectedValues, options, onSelect }: {
  label: string;
  showLabel: boolean;
  selectedValues: readonly string[];
  options: readonly string[];
  onSelect: (value: string, selected: boolean) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(DOSAGE_FORM_PAGE_SIZE);
  const searchTerm = search.trim().toLowerCase();
  const matches = options.filter((option) => option.toLowerCase().includes(searchTerm));

  return (
    <View className="gap-2.5">
      {showLabel && <Text className="text-sm font-semibold text-card-foreground">{label}</Text>}
      {options.length > DOSAGE_FORM_PAGE_SIZE && (
        <Input
          accessibilityLabel={t("medicines.searchDosageForms")}
          autoCapitalize="none"
          autoCorrect={false}
          className="h-11 rounded-xl text-sm"
          onChangeText={(text) => { setSearch(text); setLimit(DOSAGE_FORM_PAGE_SIZE); }}
          onSubmitEditing={() => void dismissKeyboard()}
          placeholder={t("medicines.searchDosageForms")}
          returnKeyType="search"
          value={search}
        />
      )}
      <FilterGroup
        label={label}
        showLabel={false}
        selectedValues={selectedValues}
        options={matches.slice(0, limit)}
        getLabel={(option) => option}
        onSelect={onSelect}
      />
      {!!searchTerm && matches.length === 0 && (
        <Text className="text-sm text-muted-foreground">{t("medicines.noDosageForms")}</Text>
      )}
      {matches.length > limit && (
        <Button className="min-h-11 self-start" onPress={() => setLimit(limit + DOSAGE_FORM_PAGE_SIZE)} size="sm" variant="outline">
          <Text>{t("medicines.moreDosageForms")}</Text>
        </Button>
      )}
    </View>
  );
}

function FilterGroup<Value extends string>({ label, showLabel, selectedValues, options, getLabel, onSelect }: {
  label: string;
  showLabel: boolean;
  selectedValues: readonly Value[];
  options: readonly Value[];
  getLabel: (value: Value) => string;
  onSelect: (value: Value, selected: boolean) => void;
}) {
  return (
    <View role="group" accessibilityLabel={label} className="gap-2.5">
      {showLabel && <Text className="text-sm font-semibold text-card-foreground">{label}</Text>}
      <View className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = selectedValues.includes(option);
          return (
            <Button
              key={option}
              role="checkbox"
              accessibilityLabel={getLabel(option)}
              accessibilityState={{ checked: selected }}
              className="min-h-11 rounded-full"
              onPress={() => onSelect(option, !selected)}
              size="sm"
              variant={selected ? "default" : "outline"}
            >
              {selected && <Icon as={Check} size={15} />}
              <Text>{getLabel(option)}</Text>
            </Button>
          );
        })}
      </View>
    </View>
  );
}
