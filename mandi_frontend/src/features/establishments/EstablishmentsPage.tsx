import RegistryImport from "./RegistryImport";
import {
  useEstablishmentKinds,
  useLocationName,
  useLocations,
  useDistrictName,
} from "@/features/establishments/registry";
import { CreateButton } from "@/components/public/ActionButton";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Building2, Tags } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Can } from "@/components/Can";
import ListPage, {
  type ListFilterChip,
  ListFilterField,
  ListFilters,
  ListFiltersButton,
  ListRowActions,
  ListSearch,
} from "@/components/public/ListPage";
import { AppDialog } from "@/components/public/AppDialog";
import { Select } from "@/components/ui/custom/Select";
import { DataTableColumnSettings } from "@/components/ui/data-table-column-settings";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import EstablishmentForm from "@/features/establishments/EstablishmentForm";
import EstablishmentTypesDialog from "@/features/establishments/EstablishmentTypesDialog";
import { useApiQuery } from "@/features/shared/api";
import { establishmentKindPluralLabel, pageCount } from "@/features/shared/labels";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useListParams } from "@/hooks/useListParams";
import { useTablePageSize } from "@/hooks/useTablePageSize";
import { useSession } from "@/lib/session";
import type { Establishment, Page } from "@/lib/api";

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

const FILTERS_ID = "establishment-filters";
const SEARCH_FIELD_OPTIONS = [
  { key: "name", label: "Name" },
  { key: "owner", label: "Owner" },
  { key: "owner_phone", label: "Owner phone" },
  { key: "address", label: "Address" },
  { key: "province", label: "Province" },
  { key: "district", label: "District" },
  { key: "license_number", label: "License number" },
] as const;

export default function EstablishmentsPage() {
  const { t } = useTranslation();
  const { permissions } = useSession();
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
  const canSearchOwner = permissions.includes("establishments.view_sensitive_source_details");
  const visibleSearchFields = SEARCH_FIELD_OPTIONS.filter(
    ({ key }) => canSearchOwner || (key !== "owner" && key !== "owner_phone"),
  );
  const configuredSearchFields = params.get("search_fields")
    ? new Set(params.get("search_fields")!.split(",").filter(Boolean))
    : new Set(["name"]);
  const configuredVisibleFields = visibleSearchFields
    .filter(({ key }) => configuredSearchFields.has(key))
    .map(({ key }) => key);
  const selectedSearchFields = configuredVisibleFields.length ? configuredVisibleFields : ["name"];
  const searchFieldsParam =
    selectedSearchFields.length === 1 && selectedSearchFields[0] === "name"
      ? ""
      : selectedSearchFields.join(",");
  const [advanced, setAdvanced] = useState(
    Boolean(kind || province || district || source || isOfficial || searchFieldsParam),
  );
  const [visibleColumns, setVisibleColumns] = useState<EstablishmentColumn[]>([...DEFAULT_COLUMNS]);
  const [pageSize, setPageSize] = useTablePageSize();
  const [open, setOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const data = useApiQuery<Page<Establishment>>(
    ["establishments"],
    "/establishments/",
    {
      search: debouncedSearch,
      search_fields: searchFieldsParam,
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
  const advancedCount =
    [kind, province, district, source, isOfficial].filter(Boolean).length +
    (searchFieldsParam ? 1 : 0);
  const clearFilters = () =>
    update({
      search: "",
      search_fields: "",
      kind: "",
      province: "",
      district: "",
      source: "",
      is_official: "",
    });
  const removeFilter = (key: string) => {
    if (key === "province") update({ province: "", district: "" });
    else update({ [key]: "" });
  };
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
  const firstRowNumber = (page - 1) * pageSize + 1;
  const provinceRow = provinces.find((item) => String(item.id) === province);
  const districtRow = (districtOptions.data ?? []).find((item) => item.value === district);
  const sourceLabels: Record<string, string> = {
    licensing: t("Licensing"),
    survey: t("Survey"),
    archive: t("Archive"),
    none: t("No external source"),
  };
  const activeFilters: ListFilterChip[] = [
    ...(kind
      ? [{ key: "kind", label: t("Type"), value: t(establishmentKindPluralLabel(kind)) }]
      : []),
    ...(province
      ? [
          {
            key: "province",
            label: t("Province"),
            value: provinceRow ? locationName(provinceRow.name, provinceRow.name_local) : province,
          },
        ]
      : []),
    ...(district
      ? [
          {
            key: "district",
            label: t("District"),
            value: districtRow ? districtName(districtRow.name, districtRow.name_local) : district,
          },
        ]
      : []),
    ...(source
      ? [{ key: "source", label: t("Source system"), value: sourceLabels[source] ?? source }]
      : []),
    ...(isOfficial
      ? [
          {
            key: "is_official",
            label: t("Survey status"),
            value: isOfficial === "true" ? t("Official") : t("Not official"),
          },
        ]
      : []),
  ];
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
    <div>
      <ListPage
        title={kind ? t(establishmentKindPluralLabel(kind)) : t("Establishments")}
        description={t("View and manage the establishment registry.")}
        onRefresh={() => void data.refetch()}
        refreshing={data.isFetching}
        icon={<Building2 aria-hidden="true" />}
        actions={
          <Can permission="establishments.add_establishment">
            <RegistryImport />
            <CreateButton onClick={() => setOpen(true)} label={t("Add establishment")} />
          </Can>
        }
        menu={
          <Can permission="establishments.change_establishment">
            <DropdownMenuItem onSelect={() => setTypesOpen(true)}>
              <Tags className="size-4" aria-hidden="true" />
              {t("Establishment types")}
            </DropdownMenuItem>
          </Can>
        }
        search={
          <ListSearch
            value={search}
            onChange={(value) => update({ search: value }, true, true)}
            placeholder={t("Search establishments")}
            label={t("Search establishments")}
          />
        }
        toolbarActions={
          <>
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
              iconOnly
            />
            <ListFiltersButton
              open={advanced}
              onToggle={() => setAdvanced((value) => !value)}
              controls={FILTERS_ID}
              count={advancedCount}
            />
          </>
        }
        filtersOpen={advanced}
        filtersId={FILTERS_ID}
        activeFilters={activeFilters}
        onRemoveFilter={removeFilter}
        onClearFilters={clearFilters}
        filters={
          <div className="space-y-3">
            <fieldset className="space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">{t("Search in")}</legend>
              <p className="text-muted-foreground text-xs">
                {t("Name is selected by default. Add fields to broaden the search.")}
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {visibleSearchFields.map(({ key, label }) => (
                  <label key={key} className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selectedSearchFields.includes(key)}
                      disabled={
                        selectedSearchFields.length === 1 && selectedSearchFields[0] === key
                      }
                      onChange={() => {
                        const next = selectedSearchFields.includes(key)
                          ? selectedSearchFields.filter((item) => item !== key)
                          : [...selectedSearchFields, key];
                        const ordered = SEARCH_FIELD_OPTIONS.filter((field) =>
                          next.includes(field.key),
                        ).map((field) => field.key);
                        update({
                          search_fields:
                            ordered.length === 1 && ordered[0] === "name" ? "" : ordered.join(","),
                        });
                      }}
                    />
                    <span>{t(label)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <ListFilters>
              <ListFilterField label={t("Type")}>
                <Select
                  placeholder={t("All types")}
                  className="w-full"
                  value={kind || "__all__"}
                  onChange={(value) => update({ kind: value === "__all__" ? "" : String(value) })}
                  options={[
                    { value: "__all__", label: t("All types") },
                    ...establishmentKinds.map((value) => ({
                      value,
                      label: t(establishmentKindPluralLabel(value)),
                    })),
                  ]}
                />
              </ListFilterField>
              <ListFilterField label={t("Province")}>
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
              </ListFilterField>
              <ListFilterField label={t("District")}>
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
              </ListFilterField>
              <ListFilterField label={t("Source system")}>
                <Select
                  placeholder={t("All sources")}
                  className="w-full"
                  value={source || "__all__"}
                  onChange={(value) => update({ source: value === "__all__" ? "" : String(value) })}
                  options={[
                    { value: "__all__", label: t("All sources") },
                    { value: "licensing", label: t("Licensing") },
                    { value: "survey", label: t("Survey") },
                    { value: "archive", label: t("Archive") },
                    { value: "none", label: t("No external source") },
                  ]}
                />
              </ListFilterField>
              <ListFilterField label={t("Survey status")}>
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
              </ListFilterField>
            </ListFilters>
          </div>
        }
        head={
          <>
            <TableHead className="w-12">{t("#")}</TableHead>
            {displayedColumns.map(({ key, label }) =>
              key === "inspection_count" || key === "last_inspection_at" ? (
                sortHeader(key, label)
              ) : (
                <TableHead key={key}>{label}</TableHead>
              ),
            )}
            <TableHead className="w-12 text-end">
              <span className="sr-only">{t("Actions")}</span>
            </TableHead>
          </>
        }
        colSpan={displayedColumns.length + 2}
        loading={data.isPending}
        error={data.error}
        onRetry={() => void data.refetch()}
        empty={rows.length === 0}
        emptyMessage={t("No records found.")}
        tableClassName="min-w-[880px]"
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
        {rows.map((establishment, index) => (
          <TableRow key={establishment.id} className="relative cursor-pointer">
            <TableCell className="text-muted-foreground tabular-nums">
              {firstRowNumber + index}
            </TableCell>
            {displayedColumns.map(({ key }) => {
              switch (key) {
                case "name":
                  return (
                    <TableCell key={key} className="font-medium">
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
                    <TableCell key={key} className="tabular-nums">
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
            <TableCell className="relative z-10 text-end">
              <ListRowActions label={t("Actions")}>
                <DropdownMenuItem asChild>
                  <Link to={`/establishments/${establishment.id}`}>{t("Open")}</Link>
                </DropdownMenuItem>
              </ListRowActions>
            </TableCell>
          </TableRow>
        ))}
      </ListPage>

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
