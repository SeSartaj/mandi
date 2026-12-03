import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, ScrollView, View } from "react-native";

import { Text } from "@/components/ui/text";
import { getEstablishment, getInspectionGroups } from "../api/establishments";
import { establishmentKeys } from "../feature-keys";
import type { InspectionSubmission } from "../types";

function SubmissionRow({ item }: { item: InspectionSubmission }) {
  const { t } = useTranslation();
  return (
    <View className="gap-1 border-t border-border py-3">
      <Text className="font-medium text-card-foreground">{item.checklist_name}</Text>
      <Text className="text-sm text-muted-foreground">{[item.submitted_by, item.submitted_at ? new Date(item.submitted_at).toLocaleString() : null].filter(Boolean).join(" · ") || t("mandi.dateUnavailable")}</Text>
    </View>
  );
}

export function EstablishmentDetailScreen() {
  const { t } = useTranslation();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const establishment = useQuery({
    queryKey: establishmentKeys.detail(id ?? ""),
    queryFn: ({ signal }) => getEstablishment(id ?? "", signal),
    enabled: Boolean(id),
  });
  const inspections = useQuery({
    queryKey: establishmentKeys.inspections(id ?? ""),
    queryFn: ({ signal }) => getInspectionGroups(id ?? "", signal),
    enabled: Boolean(id),
  });
  const record = establishment.data;

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: record?.name ?? t("mandi.establishmentDetails") }} />
      {establishment.isPending ? <View className="flex-1 items-center justify-center"><ActivityIndicator /></View> : establishment.isError || !record ? (
        <View className="flex-1 items-center justify-center px-6"><Text className="text-center text-muted-foreground">{t("mandi.loadFailed")}</Text></View>
      ) : (
        <ScrollView contentContainerClassName="gap-5 px-5 py-5">
          <View className="gap-2 rounded-2xl border border-border bg-card p-5">
            <Text className="text-2xl font-bold text-card-foreground">{record.name}</Text>
            <Text className="text-base text-muted-foreground">{record.kind}</Text>
            <Text className="text-sm leading-5 text-muted-foreground">{[record.district_name_local || record.district_name, record.province_name_local || record.province_name, record.address].filter(Boolean).join(" · ") || t("mandi.locationNotSet")}</Text>
          </View>
          <View className="flex-row gap-3">
            <View className="flex-1 gap-1 rounded-2xl border border-border bg-card p-4">
              <Text className="text-2xl font-bold text-primary">{record.inspection_stats?.total ?? record.inspection_count ?? 0}</Text>
              <Text className="text-xs text-muted-foreground">{t("mandi.totalInspections")}</Text>
            </View>
            <View className="flex-1 gap-1 rounded-2xl border border-border bg-card p-4">
              <Text className="text-2xl font-bold text-primary">{record.inspection_stats?.this_year ?? 0}</Text>
              <Text className="text-xs text-muted-foreground">{t("mandi.inspectionsThisYear")}</Text>
            </View>
          </View>
          <View className="gap-3 rounded-2xl border border-border bg-card p-5">
            <Text className="text-lg font-bold text-card-foreground">{t("mandi.inspectionHistory")}</Text>
            {inspections.isPending ? <ActivityIndicator /> : inspections.isError ? <Text className="text-sm text-muted-foreground">{t("mandi.loadFailed")}</Text> :
              inspections.data?.length ? inspections.data.map((group) => (
                <View key={group.checklist_id} className="gap-1">
                  <View className="flex-row items-center justify-between gap-2 py-2">
                    <Text className="flex-1 font-semibold text-card-foreground">{group.checklist_name}</Text>
                    <Text className="text-xs text-muted-foreground">{t("mandi.inspectionCount", { count: group.count })}</Text>
                  </View>
                  {group.submissions.map((submission) => <SubmissionRow key={submission.id} item={submission} />)}
                </View>
              )) : <Text className="text-sm text-muted-foreground">{t("mandi.noInspections")}</Text>}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
