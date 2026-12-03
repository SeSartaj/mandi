import { useQuery } from "@tanstack/react-query";
import { Stack, router } from "expo-router";
import { Search } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useScrollHeaderInset } from "@/features/navigation/hooks/use-scroll-header-inset";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";
import { getEstablishments } from "../api/establishments";
import { establishmentKeys } from "../feature-keys";
import type { Establishment } from "../types";

function EstablishmentCard({ item }: { item: Establishment }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/establishments/${item.id}`)}
      className="gap-3 rounded-2xl border border-border bg-card p-4 active:opacity-80"
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-base font-semibold text-card-foreground">{item.name}</Text>
          <Text className="text-sm text-muted-foreground">{item.kind}</Text>
        </View>
        <View className="rounded-full bg-secondary px-3 py-1">
          <Text className="text-xs font-medium text-secondary-foreground">{t("mandi.inspectionCount", { count: item.inspection_count ?? 0 })}</Text>
        </View>
      </View>
      <Text className="text-sm text-muted-foreground">
        {[item.district_name_local || item.district_name, item.province_name_local || item.province_name].filter(Boolean).join(" · ") || item.address || t("mandi.locationNotSet")}
      </Text>
    </Pressable>
  );
}

export function EstablishmentsScreen() {
  const { t } = useTranslation();
  const headerInset = useScrollHeaderInset();
  const tabInset = useTabBarInset();
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  useEffect(() => {
    const timeout = setTimeout(() => setQuerySearch(search.trim()), 250);
    return () => clearTimeout(timeout);
  }, [search]);
  const query = useQuery({
    queryKey: establishmentKeys.list(querySearch),
    queryFn: ({ signal }) => getEstablishments(querySearch, signal),
  });

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: t("navigation.establishments") }} />
      <View className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-3" style={{ marginHorizontal: 20, marginTop: headerInset + 12, marginBottom: 12 }}>
        <Icon as={Search} className="text-muted-foreground" size={19} />
        <TextInput
          accessibilityLabel={t("mandi.searchEstablishments")}
          onChangeText={setSearch}
          placeholder={t("mandi.searchEstablishments")}
          placeholderTextColor="#8a8f98"
          returnKeyType="search"
          className="h-12 flex-1 text-base text-foreground"
          value={search}
        />
      </View>
      {query.isPending ? (
        <View className="flex-1 items-center justify-center"><ActivityIndicator /></View>
      ) : query.isError ? (
        <View className="flex-1 items-center justify-center gap-3 px-6">
          <Text className="text-center text-muted-foreground">{t("mandi.loadFailed")}</Text>
          <Pressable onPress={() => void query.refetch()}><Text className="font-semibold text-primary">{t("mandi.retry")}</Text></Pressable>
        </View>
      ) : (
        <FlatList
          contentContainerClassName="gap-3 px-5"
          contentContainerStyle={{ paddingBottom: tabInset + 24 }}
          data={query.data?.results ?? []}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          renderItem={({ item }) => <EstablishmentCard item={item} />}
          ListEmptyComponent={<Text className="py-10 text-center text-muted-foreground">{t("mandi.noEstablishments")}</Text>}
          ListHeaderComponent={<Text className="pb-1 text-sm text-muted-foreground">{t("mandi.establishmentResults", { count: query.data?.count ?? 0 })}</Text>}
        />
      )}
    </View>
  );
}
