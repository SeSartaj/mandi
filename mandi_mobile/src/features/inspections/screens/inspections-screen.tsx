import { useQuery } from "@tanstack/react-query";
import { Stack, router } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, View } from "react-native";

import { Text } from "@/components/ui/text";
import { useScrollHeaderInset } from "@/features/navigation/hooks/use-scroll-header-inset";
import { useTabBarInset } from "@/features/navigation/lib/tab-bar-inset-context";
import { getChecklists, getRecentInspections } from "../api/inspections";
import { inspectionKeys } from "../feature-keys";
import { launchOdkCollect } from "../lib/launch-odk-collect";
import type { Checklist, InspectionSubmission } from "@/features/establishments/types";

function ChecklistCard({ item }: { item: Checklist }) {
  const { t } = useTranslation();
  const available = item.collection?.status === "deployed";

  async function openCollect() {
    try {
      await launchOdkCollect();
    } catch {
      Alert.alert(t("mandi.odkCollectUnavailableTitle"), t("mandi.odkCollectUnavailable"));
    }
  }

  return (
    <View className="gap-2 rounded-2xl border border-border bg-card p-4">
      <View className="flex-row items-start justify-between gap-3">
        <Text className="flex-1 text-base font-semibold text-card-foreground">{item.name}</Text>
        <View className={`rounded-full px-3 py-1 ${available ? "bg-primary/10" : "bg-secondary"}`}>
          <Text className={`text-xs font-medium ${available ? "text-primary" : "text-secondary-foreground"}`}>
            {available ? t("mandi.ready") : t("mandi.notDeployed")}
          </Text>
        </View>
      </View>
      <Text className="text-sm text-muted-foreground">{t("mandi.checklistSummary", { code: item.code, count: item.submission_count })}</Text>
      {available ? (
        <>
          <Text className="text-sm text-muted-foreground">{t("mandi.openOdkCollectHint")}</Text>
          {Platform.OS === "android" ? (
            <Pressable accessibilityRole="button" onPress={() => void openCollect()} className="mt-1 h-11 items-center justify-center rounded-xl bg-primary active:opacity-80">
              <Text className="font-semibold text-primary-foreground">{t("mandi.launchOdkCollect")}</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function SubmissionCard({ item }: { item: InspectionSubmission }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => item.establishment_id && router.push({ pathname: "/establishments/[id]", params: { id: item.establishment_id } })}
      className="gap-1 rounded-xl border border-border bg-card p-4"
    >
      <Text className="font-semibold text-card-foreground">{item.checklist_name}</Text>
      <Text className="text-sm text-muted-foreground">{item.establishment_name || t("mandi.unknownEstablishment")}</Text>
      <Text className="text-xs text-muted-foreground">{[item.submitted_by, item.submitted_at ? new Date(item.submitted_at).toLocaleDateString() : null].filter(Boolean).join(" · ")}</Text>
    </Pressable>
  );
}

export function InspectionsScreen() {
  const { t } = useTranslation();
  const headerInset = useScrollHeaderInset();
  const tabInset = useTabBarInset();
  const checklists = useQuery({ queryKey: inspectionKeys.checklists, queryFn: ({ signal }) => getChecklists(signal) });
  const recent = useQuery({ queryKey: inspectionKeys.recent, queryFn: ({ signal }) => getRecentInspections(signal) });

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: t("navigation.inspections") }} />
      <ScrollView contentContainerClassName="gap-6 px-5" contentContainerStyle={{ paddingTop: headerInset + 20, paddingBottom: tabInset + 24 }}>
        <View className="gap-2">
          <Text className="text-2xl font-bold text-foreground">{t("mandi.inspectionsTitle")}</Text>
          <Text className="text-sm leading-5 text-muted-foreground">{t("mandi.inspectionsDescription")}</Text>
        </View>
        <View className="gap-3">
          <Text className="text-lg font-semibold text-foreground">{t("mandi.checklists")}</Text>
          {checklists.isPending ? <ActivityIndicator /> : checklists.isError ? <Text className="text-sm text-muted-foreground">{t("mandi.loadFailed")}</Text> :
            checklists.data?.length ? checklists.data.map((item) => <ChecklistCard key={item.id} item={item} />) : <Text className="text-sm text-muted-foreground">{t("mandi.noChecklists")}</Text>}
        </View>
        <View className="gap-3">
          <Text className="text-lg font-semibold text-foreground">{t("mandi.recentInspections")}</Text>
          {recent.isPending ? <ActivityIndicator /> : recent.isError ? <Text className="text-sm text-muted-foreground">{t("mandi.loadFailed")}</Text> :
            recent.data?.results.length ? recent.data.results.map((item) => <SubmissionCard key={item.id} item={item} />) : <Text className="text-sm text-muted-foreground">{t("mandi.noInspections")}</Text>}
        </View>
      </ScrollView>
    </View>
  );
}
