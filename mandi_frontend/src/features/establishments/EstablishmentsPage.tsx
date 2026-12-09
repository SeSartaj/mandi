import RegistryImport from "./RegistryImport";
import {
  useEstablishmentKinds,
  useLocationName,
  useLocations,
  useDistrictName,
} from "@/features/establishments/registry";
import { CreateButton } from "@/components/public/ActionButton";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  FilterX,
  Search,
  SlidersHorizontal,
  Tags,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Can } from "@/components/Can";
import { PageSection } from "@/components/PageSection";
import { AppDialog } from "@/components/public/AppDialog";
import { Select } from "@/components/ui/custom/Select";
import { DataTableColumnSettings } from "@/components/ui/data-table-column-settings";
import AppTable from "@/components/public/AppTable";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import EstablishmentForm from "@/features/establishments/EstablishmentForm";
import EstablishmentTypesDialog from "@/features/establishments/EstablishmentTypesDialog";
import { useApiQuery } from "@/features/shared/api";
import { establishmentKindPluralLabel, pageCount } from "@/features/shared/labels";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useListParams } from "@/hooks/useListParams";
import { useTablePageSize } from "@/hooks/useTablePageSize";
import type { Establishment, Page } from "@/lib/api";
import { errorMessage } from "@/lib/api";

type DistrictFilterOption = {
  value: string;
  name: string;
  name_local: string;
  province_name: string;
  province_name_local: string;
};

const DEFAULT_COLUMNS = [
  "name",
  "kind",
  "province",
  "district",
  "inspection_count",
  "last_inspection_at",
] as const;
type EstablishmentColumn = (typeof DEFAULT_COLUMNS)[number];

export default function EstablishmentsPage() {
  const { t } = useTranslation();
  const establishmentKinds = useEstablishmentKinds();
  const locationName = useLocationName();
  const districtName = useDistrictName();
  const { provinces } = useLocations();
  const { params, update, page, setPage } = useListParams();
  const search = params.get("search") ?? "";
  const debouncedSearch = useDebouncedValue(search, 300);
  const kind = params.get("kind") ?? "";
  const province = params.get("province") ?? "";
  const district = params.get("district") ?? "";
  const source = params.get("source") ?? "";
  const isOfficial = params.get("is_official") ?? "";
  const ordering = params.get("ordering") ?? "";
  const [advanced, setAdvanced] = useState(Boolean(province || district || source || isOfficial));
  const [visibleColumns, setVisibleColumns] = useState<EstablishmentColumn[]>([...DEFAULT_COLUMNS]);
  const [pageSize, setPageSize] = useTablePageSize();
  const [open, setOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const data = useApiQuery<Page<Establishment>>(
    ["establishments"],
    "/establishments/",
    {
      search: debouncedSearch,
      kind,
      province,
      district,
      source,
      is_official: isOfficial,
      ordering,
      page,
      page_size: pageSize,
    },
    { keepPreviousData: true },
  );

  const districtOptions = useApiQuery<DistrictFilterOption[]>(
    ["establishment-district-options"],
    "/establishments/district-options/",
    { province },
    { enabled: advanced },
  );
  const advancedCount = [province, district, source, isOfficial].filter(Boolean).length;
  const hasFilters = Boolean(search || kind || province || district || source || isOfficial);
  const columnOptions = [
    { key: "name", label: t("Name") },
    { key: "kind", label: t("Type") },
    { key: "province", label: t("Province") },
    { key: "district", label: t("District") },
    { key: "inspection_count", label: t("Total inspections") },
    { key: "last_inspection_at", label: t("Last inspection") },
  ] as const;
  const displayedColumns = visibleColumns.flatMap((key) => {
    const column = columnOptions.find((item) => item.key === key);
    return column ? [column] : [];
  });

  const rows = data.data?.results ?? [];
  const count = data.data?.count ?? 0;
  const totalPages = pageCount(count, pageSize);
  const sortHeader = (field: "inspection_count" | "last_inspection_at", label: string) => {
    const active = ordering === field || ordering === `-${field}`;
    const descending = ordering === `-${field}`;
    const SortIcon = active ? (descending ? ArrowDown : ArrowUp) : ArrowUpDown;
    return (
      <TableHead
        key={field}
        aria-sort={active ? (descending ? "descending" : "ascending") : "none"}
      >
        <button
          type="button"
          className="focus-visible:ring-ring flex items-center gap-1 rounded-sm py-2 text-start focus-visible:ring-2 focus-visible:outline-none"
          onClick={() => update({ ordering: active && !descending ? `-${field}` : field })}
        >
          {label}{" "}
          <SortIcon className={active ? "size-3" : "size-3 opacity-40"} aria-hidden="true" />
        </button>
      </TableHead>
    );
  };

  return (
    <div className="space-y-6">
      <PageSection
        headingLevel={1}
        title={kind ? t(establishmentKindPluralLabel(kind)) : t("Establishments")}
        headerClassName="pb-4"
        actions={
          <div className="flex flex-wrap gap-2">
            <Can permission="establishments.change_establishment">
              <Button variant="outline" onClick={() => setTypesOpen(true)}>
                <Tags />
                {t("Establishment types")}
              </Button>
            </Can>
            <Can permission="establishments.add_establishment">
              <RegistryImport />
              <CreateButton onClick={() => setOpen(true)} label={t("Add establishment")} />
            </Can>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="bg-card space-y-4 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-0 flex-1 basis-60">
                <Search className="text-muted-foreground absolute start-3 top-1/2 size-4 -translate-y-1/2" />
                <Input
                  className="ps-9"
                  value={search}
                  onChange={(event) => {
                    update({ search: event.target.value }, true, true);
                  }}
                  aria-label={t("Search establishments")}
                  placeholder={t("Search establishments")}
                />
              </div>
              <Select
                placeholder={t("All types")}
                value={kind || "__all__"}
                onChange={(value) => {
                  update({ kind: value === "__all__" ? "" : String(value) });
                }}
                options={[
                  { value: "__all__", label: t("All types") },
                  ...establishmentKinds.map((value) => ({
                    value,
                    label: t(establishmentKindPluralLabel(value)),
                  })),
                ]}
              />
              <Button
                variant="ghost"
                disabled={!hasFilters}
                onClick={() =>
                  update({
                    search: "",
                    kind: "",
                    province: "",
                    district: "",
                    source: "",
                    is_official: "",
                  })
                }
              >
                <FilterX aria-hidden="true" />
                {t("Clear filters")}
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-label={t("Advanced filters")}
                title={t("Advanced filters")}
                aria-expanded={advanced}
                aria-controls="establishment-advanced-filters"
                onClick={() => setAdvanced((value) => !value)}
              >
                <SlidersHorizontal aria-hidden="true" />
                <span className="sr-only">{t("Advanced filters")}</span>
                {advancedCount > 0 && <span aria-hidden="true">{advancedCount}</span>}
                <ChevronDown
                  aria-hidden="true"
                  className={
                    advanced
                      ? "size-4 rotate-180 transition-transform"
                      : "size-4 transition-transform"
                  }
                />
              </Button>
            </div>

            <div
              id="establishment-advanced-filters"
              className={advanced ? "grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3" : "hidden"}
            >
              <div className="space-y-1.5">
                <span className="text-muted-foreground block text-xs font-medium">
                  {t("Province")}
                </span>
                <Select
                  placeholder={t("All provinces")}
                  className="w-full"
                  value={province || "__all__"}
                  onChange={(value) =>
                    update({ province: value === "__all__" ? "" : String(value), district: "" })
                  }
                  options={[
                    { value: "__all__", label: t("All provinces") },
                    ...provinces.map((item) => ({
                      value: String(item.id),
                      label: locationName(item.name, item.name_local),
                    })),
                  ]}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-muted-foreground block text-xs font-medium">
                  {t("District")}
                </span>
                <Select
                  placeholder={t("All districts")}
                  className="w-full"
                  value={district || "__all__"}
                  busy={districtOptions.isFetching}
                  onChange={(value) =>
                    update({ district: value === "__all__" ? "" : String(value) })
                  }
                  options={[
                    { value: "__all__", label: t("All districts") },
                    ...(districtOptions.data ?? []).map((item) => ({
                      value: item.value,
                      label: province
                        ? districtName(item.name, item.name_local)
                        : `${locationName(item.province_name, item.province_name_local)} · ${districtName(item.name, item.name_local)}`,
                    })),
                  ]}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-muted-foreground block text-xs font-medium">
                  {t("Source system")}
                </span>
                <Select
                  placeholder={t("All sources")}
                  className="w-full"
                  value={source || "__all__"}
                  onChange={(value) =>
                    update({ source: value === "__all__" ? "" : String(value) })
                  }
                  options={[
                    { value: "__all__", label: t("All sources") },
                    { value: "licensing", label: t("Licensing") },
                    { value: "survey", label: t("Survey") },
                    { value: "archive", label: t("Archive") },
                    { value: "none", label: t("No external source") },
                  ]}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-muted-foreground block text-xs font-medium">
                  {t("Survey status")}
                </span>
                <Select
                  placeholder={t("Any")}
                  className="w-full"
                  value={isOfficial || "__all__"}
                  onChange={(value) =>
                    update({ is_official: value === "__all__" ? "" : String(value) })
                  }
                  options={[
                    { value: "__all__", label: t("Any") },
                    { value: "true", label: t("Official") },
                    { value: "false", label: t("Not official") },
                  ]}
                />
              </div>
              <DataTableColumnSettings
                columns={columnOptions}
                visibleColumns={visibleColumns}
                onChange={setVisibleColumns}
                onReset={() => setVisibleColumns([...DEFAULT_COLUMNS])}
                labels={{
                  button: t("Columns"),
                  title: t("Choose columns"),
                  reset: t("Show all columns"),
                  moveUp: t("Move column up"),
                  moveDown: t("Move column down"),
                }}
                idPrefix="establishment-column"
              />
            </div>
          </div>

          {data.isPending ? (
            <AppLoader label={t("Loading…")} className="py-10" />
          ) : data.error ? (
            <AppErrorState message={errorMessage(data.error)} onRetry={() => data.refetch()} />
          ) : (
            <AppTable
              className="min-w-[760px]"
              pagination={{
                page,
                pageSize,
                totalPages,
                totalItems: count,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
              }}
            >
              <TableHeader>
                <TableRow>
                  {displayedColumns.map(({ key, label }) =>
                    key === "inspection_count" || key === "last_inspection_at" ? (
                      sortHeader(key, label)
                    ) : (
                      <TableHead key={key}>{label}</TableHead>
                    ),
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((establishment) => (
                  <TableRow
                    key={establishment.id}
                    className="hover:bg-muted/50 relative cursor-pointer"
                  >
                    {displayedColumns.map(({ key }) => {
                      switch (key) {
                        case "name":
                          return (
                            <TableCell key={key}>
                              <Link
                                className="entity-link focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                                to={`/establishments/${establishment.id}`}
                              >
                                {establishment.name}
                              </Link>
                            </TableCell>
                          );
                        case "kind":
                          return (
                            <TableCell key={key}>
                              {t(establishmentKindPluralLabel(establishment.kind))}
                            </TableCell>
                          );
                        case "province":
                          return (
                            <TableCell key={key}>
                              {locationName(
                                establishment.province_name,
                                establishment.province_name_local,
                              ) || "—"}
                            </TableCell>
                          );
                        case "district":
                          return (
                            <TableCell key={key}>
                              {districtName(
                                establishment.district_name,
                                establishment.district_name_local,
                              ) || "—"}
                            </TableCell>
                          );
                        case "inspection_count":
                          return (
                            <TableCell key={key}>
                              {(establishment.inspection_count ?? 0).toLocaleString()}
                            </TableCell>
                          );
                        case "last_inspection_at":
                          return (
                            <TableCell key={key}>
                              <SystemDateTime
                                value={
                                  establishment.last_inspection_at
                                    ? new Intl.DateTimeFormat("en-CA", {
                                        timeZone: "Asia/Kabul",
                                        year: "numeric",
                                        month: "2-digit",
                                        day: "2-digit",
                                      }).format(new Date(establishment.last_inspection_at))
                                    : null
                                }
                              />
                            </TableCell>
                          );
                      }
                    })}
                  </TableRow>
                ))}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={displayedColumns.length}
                      className="text-muted-foreground py-8 text-center"
                    >
                      {t("No records found.")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </AppTable>
          )}
        </div>
      </PageSection>

      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Add establishment")}
        size="lg"
        contentClassName="max-h-[90vh] overflow-y-auto"
      >
        <EstablishmentForm onClose={() => setOpen(false)} />
      </AppDialog>

      <EstablishmentTypesDialog open={typesOpen} onOpenChange={setTypesOpen} />
    </div>
  );
}
