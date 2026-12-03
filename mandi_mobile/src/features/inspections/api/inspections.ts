import { apiClient } from "@/lib/api-client";
import type { Checklist, InspectionSubmission, Page } from "@/features/establishments/types";

export async function getChecklists(signal: AbortSignal): Promise<Checklist[]> {
  const { data } = await apiClient.get<Checklist[]>("/checklists/", { signal });
  return data;
}

export async function getRecentInspections(signal: AbortSignal): Promise<Page<InspectionSubmission>> {
  const { data } = await apiClient.get<Page<InspectionSubmission>>("/submissions/", {
    params: { page: 1, page_size: 20 },
    signal,
  });
  return data;
}
