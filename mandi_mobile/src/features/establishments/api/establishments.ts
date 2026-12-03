import { apiClient } from "@/lib/api-client";
import type { Establishment, InspectionGroup, Page } from "../types";

export async function getEstablishments(search: string, signal: AbortSignal): Promise<Page<Establishment>> {
  const { data } = await apiClient.get<Page<Establishment>>("/establishments/", {
    params: { search: search || undefined, page: 1, page_size: 50 },
    signal,
  });
  return data;
}

export async function getEstablishment(id: string, signal: AbortSignal): Promise<Establishment> {
  const { data } = await apiClient.get<Establishment>(`/establishments/${encodeURIComponent(id)}/`, { signal });
  return data;
}

export async function getInspectionGroups(id: string, signal: AbortSignal): Promise<InspectionGroup[]> {
  const { data } = await apiClient.get<InspectionGroup[]>(`/establishments/${encodeURIComponent(id)}/collection-groups/`, { signal });
  return data;
}
