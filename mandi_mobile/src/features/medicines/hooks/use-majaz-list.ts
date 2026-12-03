import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { getMajazPage } from "../api/majaz";
import { DEFAULT_MAJAZ_FILTERS } from "../constants";
import { medicineKeys } from "../feature-keys";
import { clearMajazFilters, setMajazFilterOption } from "../filter-selection";
import type { MajazFilterSection, MajazFilters, SetMajazFilterOption } from "../types";

export function useMajazList() {
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [filters, setFilters] = useState<MajazFilters>(DEFAULT_MAJAZ_FILTERS);

  useEffect(() => {
    const timeout = setTimeout(() => setQuerySearch(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);

  const query = useInfiniteQuery({
    queryKey: medicineKeys.majazList(querySearch, filters),
    queryFn: ({ pageParam, signal }) => getMajazPage(pageParam, querySearch, filters, signal),
    initialPageParam: 1,
    getNextPageParam: (page, _pages, pageParam) => page.next ? pageParam + 1 : undefined,
  });

  function clearSearch() {
    setSearch("");
    setQuerySearch("");
  }

  function submitSearch() {
    setQuerySearch(search.trim());
  }

  function reset() {
    clearSearch();
    setFilters(DEFAULT_MAJAZ_FILTERS);
  }

  const setFilterOption: SetMajazFilterOption = (field, value, selected) => {
    setFilters((current) => setMajazFilterOption(current, field, value, selected));
  };

  function resetFilters(section: MajazFilterSection) {
    setFilters((current) => clearMajazFilters(current, section));
  }

  return { query, search, setSearch, clearSearch, submitSearch, filters, setFilterOption, resetFilters, reset };
}
