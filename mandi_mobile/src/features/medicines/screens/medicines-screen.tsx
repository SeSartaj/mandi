import { CircleAlert, SearchX } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { dismissKeyboard, KeyboardScreen } from "@/components/ui/keyboard-screen";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";

import { MajazCard } from "../components/cards/majaz-card";
import { MajazFilterSheet } from "../components/dialogs/majaz-filter-sheet";
import { MajazSearch } from "../components/forms/majaz-search";
import { useMajazList } from "../hooks/use-majaz-list";
import type { MajazFilterSection, MajazItem } from "../types";

export function MedicinesScreen() {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const tabBarInset = useTabBarInset();
  const { query, search, setSearch, clearSearch, submitSearch, filters, setFilterOption, resetFilters, reset } = useMajazList();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterSection, setFilterSection] = useState<MajazFilterSection>("all");
  const listRef = useRef<FlatList<MajazItem>>(null);
  const items = query.data?.pages.flatMap((page) => page.results) ?? [];
  const hasCriteria = Boolean(search.trim()) || Object.values(filters).some((options) => options.length > 0);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [filters, search]);

  function loadMore() {
    if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
  }

  function openFilters(section: MajazFilterSection) {
    setFilterSection(section);
    void dismissKeyboard().then(() => setFiltersOpen(true));
  }

  function runSearch() {
    submitSearch();
    void dismissKeyboard();
  }

  return (
    <KeyboardScreen className="bg-background">
      <View className="w-full max-w-2xl flex-1 self-center" style={{ paddingTop: top }}>
        <MajazSearch
          search={search}
          onSearchChange={setSearch}
          onClearSearch={clearSearch}
          onSubmitSearch={runSearch}
          filters={filters}
          onResetFilters={() => resetFilters("all")}
          onChangeFilter={setFilterOption}
          filtersOpen={filtersOpen}
          onOpenFilters={openFilters}
        />
        <FlatList
          ref={listRef}
          className="flex-1 bg-muted/40"
          contentContainerClassName="px-3 pt-2.5"
          contentContainerStyle={{ paddingBottom: tabBarInset + 16 }}
          contentInsetAdjustmentBehavior="never"
          data={items}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => String(item.id)}
          onEndReached={query.isFetchNextPageError ? undefined : loadMore}
          onEndReachedThreshold={0.4}
          onRefresh={() => void query.refetch()}
          refreshing={query.isRefetching}
          renderItem={({ item }) => <MajazCard item={item} />}
          ListEmptyComponent={query.isPending ? (
            <View accessibilityRole="progressbar" accessibilityLabel={t("medicines.loading")} className="gap-3">
              <Skeleton className="h-24 rounded-2xl" />
              <Skeleton className="h-24 rounded-2xl" />
              <Skeleton className="h-24 rounded-2xl" />
            </View>
          ) : (
            <View className="items-center gap-3 rounded-2xl border border-border bg-card px-5 py-8">
              <Icon as={query.isError ? CircleAlert : SearchX} className="text-muted-foreground" size={27} />
              <Text className="text-center text-lg font-bold">{t(query.isError ? "medicines.errorTitle" : "medicines.emptyTitle")}</Text>
              <Text className="text-center text-sm leading-5 text-muted-foreground">
                {t(query.isError ? "medicines.errorDescription" : hasCriteria ? "medicines.emptyFiltered" : "medicines.emptyDescription")}
              </Text>
              {query.isError && <Button onPress={() => void query.refetch()}><Text>{t("medicines.retry")}</Text></Button>}
              {!query.isError && hasCriteria && <Button onPress={reset} variant="outline"><Text>{t("medicines.clearSearchAndFilters")}</Text></Button>}
            </View>
          )}
          ListFooterComponent={query.hasNextPage ? (
            <View className="items-center py-3">
              {query.isFetchingNextPage ? (
                <ActivityIndicator accessibilityLabel={t("medicines.loading")} />
              ) : (
                <Button disabled={query.isFetching} onPress={loadMore} variant="outline">
                  <Text>{t(query.isFetchNextPageError ? "medicines.retry" : "medicines.loadMore")}</Text>
                </Button>
              )}
            </View>
          ) : undefined}
        />
      </View>
      <MajazFilterSheet
        isPresented={filtersOpen}
        section={filterSection}
        filters={filters}
        onChange={setFilterOption}
        onReset={() => resetFilters(filterSection)}
        onDismiss={() => setFiltersOpen(false)}
      />
    </KeyboardScreen>
  );
}
