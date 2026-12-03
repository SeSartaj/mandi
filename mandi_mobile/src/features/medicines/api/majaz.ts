import { apiClient } from "../../../lib/api-client";

import type { MajazFilters, MajazPage } from "../types";

export async function getMajazPage(
  page: number,
  search: string,
  filters: MajazFilters,
  signal: AbortSignal,
): Promise<MajazPage> {
  const { data } = await apiClient.get<MajazPage>("/api/registration/majaz/", {
    signal,
    paramsSerializer: { indexes: null },
    params: {
      page,
      search: search || undefined,
      category: filters.category,
      dosage_form: filters.dosageForm,
      type: filters.type,
    },
  });
  return data;
}

export async function getMajazDosageForms(signal: AbortSignal): Promise<string[]> {
  const { data } = await apiClient.get<string[]>("/api/registration/majaz/dosage-forms/", { signal });
  return data;
}
