import { DEFAULT_MAJAZ_FILTERS } from "./constants";
import type { MajazFilterField, MajazFilterSection, MajazFilters } from "./types";

export function setMajazFilterOption<Field extends MajazFilterField>(
  filters: MajazFilters,
  field: Field,
  value: MajazFilters[Field][number],
  selected: boolean,
): MajazFilters {
  const options: readonly MajazFilters[Field][number][] = filters[field];
  if (options.includes(value) === selected) return filters;

  return {
    ...filters,
    [field]: selected ? [...options, value].sort() : options.filter((option) => option !== value),
  };
}

export function clearMajazFilters(filters: MajazFilters, section: MajazFilterSection): MajazFilters {
  return section === "all" ? DEFAULT_MAJAZ_FILTERS : { ...filters, [section]: [] };
}
