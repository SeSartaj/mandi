import type { MajazCategory, MajazFilters, MajazType } from "./types";

export const MAJAZ_CATEGORIES = ["OTC", "POM", "CSL", "SPECIAL"] as const satisfies readonly MajazCategory[];
export const MAJAZ_TYPES = ["normal", "basic"] as const satisfies readonly MajazType[];

export const DEFAULT_MAJAZ_FILTERS: MajazFilters = { category: [], dosageForm: [], type: [] };
