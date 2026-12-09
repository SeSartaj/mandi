import {
  ChevronDown,
  FilterX,
  MoreVertical,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import AppPagination from "@/components/public/AppPagination";
import PageHeader from "@/components/public/PageHeader";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Keeps row borders and header fill full-bleed while padding the first column. */
const TABLE_CELL_INSET = "[&_th:first-child]:ps-3 [&_td:first-child]:ps-3";

export type ListPagePaginationProps = {
  page: number;
  pageSize: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

export type ListFilterChip = {
  key: string;
  label: string;
  value: string;
};

type ListPageProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Icon tile shown before the title. */
  icon?: ReactNode;
  /** Small status badge rendered next to the title. */
  badge?: ReactNode;
  /** One or two primary buttons for the banner. */
  actions?: ReactNode;
  /** Extra commands collected in the vertical-dot Actions menu. */
  menu?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Controls on the start side of the toolbar (usually the search field). */
  search?: ReactNode;
  /** Controls on the end side of the toolbar (columns, filters). */
  toolbarActions?: ReactNode;
  /** Advanced filters revealed below the toolbar, inside the same panel. */
  filters?: ReactNode;
  /** Active filters shown as removable chips under the toolbar. */
  activeFilters?: ListFilterChip[];
  onRemoveFilter?: (key: string) => void;
  onClearFilters?: () => void;
  filtersOpen?: boolean;
  filtersId?: string;
  /** Header cells rendered inside the table head row. */
  head: ReactNode;
  /** Body rows. */
  children: ReactNode;
  colSpan: number;
  loading?: boolean;
  empty?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyMessage?: string;
  /** Total rows shown in the footer when the list is not paged. */
  totalItems?: number;
  pagination?: ListPagePaginationProps;
  tableClassName?: string;
  className?: string;
};

/**
 * One panel list layout: header, toolbar, table and paging footer share a single
 * card so every main list page looks and behaves the same.
 */
export default function ListPage({
  title,
  description,
  icon,
  badge,
  actions,
  menu,
  onRefresh,
  refreshing = false,
  search,
  toolbarActions,
  filters,
  activeFilters = [],
  onRemoveFilter,
  onClearFilters,
  filtersOpen = false,
  filtersId,
  head,
  children,
  colSpan,
  loading = false,
  empty = false,
  error,
  onRetry,
  emptyMessage,
  totalItems,
  pagination,
  tableClassName,
  className,
}: ListPageProps) {
  const { t } = useTranslation();
  const headerMenu =
    menu || onRefresh ? (
      <>
        {menu}
        {menu && onRefresh && <DropdownMenuSeparator />}
        {onRefresh && (
          <DropdownMenuItem onSelect={onRefresh}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} aria-hidden="true" />
            {t("Refresh")}
          </DropdownMenuItem>
        )}
      </>
    ) : undefined;

  return (
    <div className={cn("space-y-4", className)}>
      <PageHeader
        icon={icon}
        title={title}
        badge={badge}
        description={description}
        actions={actions}
        menu={headerMenu}
      />

      <div className="bg-card overflow-hidden rounded-xl border shadow-xs">
        {(search || toolbarActions) && (
          <div className="flex flex-wrap items-center gap-2 p-3">
            {search && (
              <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 sm:basis-0">
                {search}
              </div>
            )}
            {toolbarActions && (
              <div className="ms-auto flex shrink-0 items-center gap-2">{toolbarActions}</div>
            )}
          </div>
        )}

        {activeFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
            <span className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
              {t("Active filters")}
              <span className="bg-primary text-primary-foreground flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] tabular-nums">
                {activeFilters.length}
              </span>
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {activeFilters.map((filter) => (
                <span
                  key={filter.key}
                  className="border-border bg-muted/40 inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs"
                >
                  <span className="text-muted-foreground">{filter.label}:</span>
                  <span className="text-foreground max-w-40 truncate font-medium">
                    {filter.value}
                  </span>
                  {onRemoveFilter && (
                    <button
                      type="button"
                      onClick={() => onRemoveFilter(filter.key)}
                      aria-label={`${t("Remove filter")} ${filter.label}`}
                      className="text-muted-foreground focus-visible:ring-ring rounded-full p-0.5 hover:bg-orange-500/10 hover:text-orange-600 focus-visible:ring-2 focus-visible:outline-none dark:hover:text-orange-400"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            {onClearFilters && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onClearFilters}
                className="text-muted-foreground ms-auto h-7 gap-1 px-2 text-xs hover:bg-orange-500/10 hover:text-orange-600 dark:hover:text-orange-400"
              >
                <FilterX className="size-3" aria-hidden="true" />
                {t("Clear all")}
              </Button>
            )}
          </div>
        )}

        {filters && filtersOpen && (
          <div id={filtersId} className="border-t p-3">
            {filters}
          </div>
        )}

        {error ? (
          <div className="border-t p-6">
            <AppErrorState message={errorMessage(error)} onRetry={onRetry} />
          </div>
        ) : (
          <div className="pb-3">
            <Table
              className={cn(TABLE_CELL_INSET, tableClassName)}
              containerClassName="overflow-y-hidden"
            >
              <TableHeader>
                <TableRow>{head}</TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={colSpan} className="py-10 text-center">
                      <AppLoader label={t("Loading…")} />
                    </TableCell>
                  </TableRow>
                ) : empty ? (
                  <TableRow>
                    <TableCell
                      colSpan={colSpan}
                      className="text-muted-foreground py-10 text-center"
                    >
                      {emptyMessage ?? t("No records found.")}
                    </TableCell>
                  </TableRow>
                ) : (
                  children
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {!error && (
          <div className="border-t px-3 py-3">
            {pagination ? (
              <AppPagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                totalPages={pagination.totalPages}
                totalItems={pagination.totalItems}
                onPageChange={pagination.onPageChange}
                onPageSizeChange={pagination.onPageSizeChange}
              />
            ) : (
              <p className="text-muted-foreground py-1 text-end text-sm">
                {t("total")}:{" "}
                <span className="text-foreground font-medium tabular-nums">
                  {(totalItems ?? 0).toLocaleString()}
                </span>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type ListSearchProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  className?: string;
};
export function ListSearch({ value, onChange, placeholder, label, className }: ListSearchProps) {
  return (
    <div className={cn("relative min-w-0 flex-1 basis-0", className)}>
      <Search
        className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
        aria-hidden="true"
      />
      <Input
        className="ps-9"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label ?? placeholder}
        placeholder={placeholder}
      />
    </div>
  );
}

type ListRowActionsProps = {
  label: string;
  children: ReactNode;
};
/** Kebab menu shared by list rows. */
export function ListRowActions({ label, children }: ListRowActionsProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={label}>
          <MoreVertical className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type ListGrowProps = {
  children: ReactNode;
  className?: string;
};

/** Grid for advanced filters inside the list panel. */
export function ListFilters({ children, className }: ListGrowProps) {
  return (
    <div className={cn("grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {children}
    </div>
  );
}

type ListFilterFieldProps = {
  label: ReactNode;
  children: ReactNode;
  className?: string;
};

export function ListFilterField({ label, children, className }: ListFilterFieldProps) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <span className="text-muted-foreground block text-xs font-medium">{label}</span>
      {children}
    </div>
  );
}

type ListFiltersButtonProps = {
  open: boolean;
  onToggle: () => void;
  /** id of the filters region toggled by this button. */
  controls?: string;
  /** Number of active filters; shown as a badge on small screens. */
  count?: number;
  label?: string;
};

/** Filters toggle: icon-only on small screens, labelled from `sm` up. */
export function ListFiltersButton({
  open,
  onToggle,
  controls,
  count = 0,
  label,
}: ListFiltersButtonProps) {
  const { t } = useTranslation();
  const text = label ?? t("Filters");

  return (
    <Button
      type="button"
      variant={open ? "secondary" : "outline"}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={text}
      title={text}
      onClick={onToggle}
      className="relative shrink-0"
    >
      <SlidersHorizontal aria-hidden="true" />
      <span className="hidden sm:inline">{text}</span>
      {count > 0 && (
        <>
          <span
            aria-hidden="true"
            className="bg-primary text-primary-foreground absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] tabular-nums sm:hidden"
          >
            {count}
          </span>
          <span className="hidden text-xs tabular-nums sm:inline" aria-hidden="true">
            {count}
          </span>
        </>
      )}
      <ChevronDown
        aria-hidden="true"
        className={cn("hidden size-4 transition-transform sm:block", open && "rotate-180")}
      />
    </Button>
  );
}
