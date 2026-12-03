export type MajazCategory = "POM" | "OTC" | "CSL" | "SPECIAL";
export type MajazType = "normal" | "basic";

export type MajazFilters = {
  category: readonly MajazCategory[];
  dosageForm: readonly string[];
  type: readonly MajazType[];
};

export type MajazFilterField = keyof MajazFilters;
export type MajazFilterSection = MajazFilterField | "all";
export type SetMajazFilterOption = <Field extends MajazFilterField>(
  field: Field, value: MajazFilters[Field][number], selected: boolean,
) => void;

export type MajazItem = {
  id: number;
  generic_name: string | null;
  dosage_form: string | null;
  strength: string | null;
  volume: string | null;
  who_atc_code: string | null;
  category: MajazCategory;
  type: MajazType | null;
};

export type MajazPage = {
  count: number;
  next: string | null;
  previous: string | null;
  results: MajazItem[];
};
