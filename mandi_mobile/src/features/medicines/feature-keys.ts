import type { MajazFilters } from "./types";

export const medicineKeys = {
  majazList: (search: string, filters: MajazFilters) =>
    ["medicines", "majaz", { search, ...filters }] as const,
  majazDosageForms: ["medicines", "majaz", "dosage-forms"] as const,
};
