import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BarChart3, ClipboardList, Download, Link2Off, Play, Plus, Printer } from "lucide-react";

import {
  api,
  errorMessage,
  type Page,
  type Establishment,
  type Employee,
  type Submission,
} from "@/lib/api";
import { useSession } from "@/lib/session";
import { PageSection } from "@/components/PageSection";
import ListPage, { ListRowActions, ListSearch } from "@/components/public/ListPage";
import { AppDialog } from "@/components/public/AppDialog";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/custom/Select";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { pageCount } from "@/features/shared/labels";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useTablePageSize } from "@/hooks/useTablePageSize";

type CoverageRow = {
  id: string;
  name: string;
  kind: string;
  province: string;
  district: string;
  submitted: number;
  approved: number;
  target: number;
  remaining: number;
  last_visit: string | null;
};
type Task = {
  id: number;
  title: string;
  description: string;
  kind: string;
  establishment_name: string;
  assignee_name: string;
  due_date: string;
  status: string;
  resolution: string;
};
const labelClass = "block space-y-1 text-sm";

const taskStatusVariant = (status: string) => {
  if (status === "resolved") return "default" as const;
  if (status === "in_progress") return "orange" as const;
  return "blue" as const;
};

export function CoveragePage() {
  const { t } = useTranslation();
  const [year, setYear] = useState(new Date().getFullYear());
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [never, setNever] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useTablePageSize();
  const [targetKind, setTargetKind] = useState("");
  const [visits, setVisits] = useState(1);
  const { permissions } = useSession();
  const client = useQueryClient();
  const params = {
    year,
    search: debouncedSearch,
    page,
    page_size: pageSize,
    never_inspected: never ? "1" : "0",
  };
  const query = useQuery({
    queryKey: ["coverage", params],
    queryFn: async () => (await api.get<Page<CoverageRow>>("/reports/coverage/", { params })).data,
  });
  const types = useQuery({
    queryKey: ["coverage-types"],
    queryFn: async () =>
      (await api.get<{ code: string; name: string }[]>("/establishment-types/")).data,
  });
  const targets = useQuery({
    queryKey: ["targets", year],
    queryFn: async () =>
      (
        await api.get<{ kind_id: string; visits_per_year: number }[]>("/inspection-targets/", {
          params: { year },
        })
      ).data,
  });
  const save = useMutation({
    mutationFn: () =>
      api.post("/inspection-targets/", { year, kind: targetKind, visits_per_year: visits }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["coverage"] });
      client.invalidateQueries({ queryKey: ["targets"] });
    },
  });
  const download = useMutation({
    mutationFn: async (format: string) => {
      const response = await api.get("/reports/coverage/", {
        params: { ...params, export: format },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `coverage-${year}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });

  const rows = query.data?.results ?? [];
  const count = query.data?.count ?? 0;
  const totalPages = pageCount(count, pageSize);
  const firstRowNumber = (page - 1) * pageSize + 1;

  return (
    <div className="space-y-6">
      <ListPage
        title={t("Inspection coverage")}
        description={t(
          "Submitted and approved visits are counted separately. Rejected submissions do not satisfy coverage targets.",
        )}
        onRefresh={() => void query.refetch()}
        refreshing={query.isFetching}
        icon={<BarChart3 aria-hidden="true" />}
        badge={<Badge variant="secondary">{year}</Badge>}
        actions={
          <Button
            variant="outline"
            disabled={download.isPending}
            onClick={() => download.mutate("csv")}
          >
            <Download aria-hidden="true" />
            {t("Export CSV")}
          </Button>
        }
        menu={
          <>
            <DropdownMenuItem
              disabled={download.isPending}
              onSelect={() => download.mutate("xlsx")}
            >
              <Download className="size-4" aria-hidden="true" />
              {t("Export XLSX")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => window.print()}>
              <Printer className="size-4" aria-hidden="true" />
              {t("Print")}
            </DropdownMenuItem>
          </>
        }
        search={
          <>
            <ListSearch
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder={t("Search establishments")}
              label={t("Search establishments")}
            />
            <Input
              type="number"
              min="2000"
              max="2200"
              className="w-28"
              value={year}
              aria-label={t("Year")}
              title={t("Year")}
              onChange={(event) => {
                setYear(Number(event.target.value));
                setPage(1);
              }}
            />
            <label className="text-muted-foreground flex h-9 items-center gap-2 rounded-md border px-3 text-sm whitespace-nowrap">
              <input
                type="checkbox"
                className="size-4"
                checked={never}
                onChange={(event) => {
                  setNever(event.target.checked);
                  setPage(1);
                }}
              />
              {t("Never inspected this year")}
            </label>
          </>
        }
        head={
          <>
            <TableHead className="w-12">{t("#")}</TableHead>
            <TableHead>{t("Establishment")}</TableHead>
            <TableHead>{t("Province")}</TableHead>
            <TableHead className="text-end">{t("Submitted")}</TableHead>
            <TableHead className="text-end">{t("Approved")}</TableHead>
            <TableHead className="text-end">{t("Target")}</TableHead>
            <TableHead className="text-end">{t("Remaining")}</TableHead>
            <TableHead>{t("Last visit")}</TableHead>
            <TableHead className="w-12 text-end">
              <span className="sr-only">{t("Actions")}</span>
            </TableHead>
          </>
        }
        colSpan={9}
        loading={query.isPending}
        error={query.error ?? download.error ?? save.error}
        onRetry={() => void query.refetch()}
        empty={rows.length === 0}
        emptyMessage={t("No records found.")}
        tableClassName="min-w-[900px]"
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
        {rows.map((row, index) => (
          <TableRow key={row.id} className="relative cursor-pointer">
            <TableCell className="text-muted-foreground tabular-nums">
              {firstRowNumber + index}
            </TableCell>
            <TableCell className="font-medium">
              <Link
                className="entity-link focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                to={`/establishments/${row.id}`}
              >
                {row.name}
              </Link>
            </TableCell>
            <TableCell>{row.province || "—"}</TableCell>
            <TableCell className="text-end tabular-nums">{row.submitted}</TableCell>
            <TableCell className="text-end tabular-nums">{row.approved}</TableCell>
            <TableCell className="text-end tabular-nums">{row.target}</TableCell>
            <TableCell className="text-end tabular-nums">{row.remaining}</TableCell>
            <TableCell>
              {row.last_visit ? <SystemDateTime value={row.last_visit.slice(0, 10)} /> : t("Never")}
            </TableCell>
            <TableCell className="relative z-10 text-end">
              <ListRowActions label={t("Actions")}>
                <DropdownMenuItem asChild>
                  <Link to={`/establishments/${row.id}`}>{t("Open establishment")}</Link>
                </DropdownMenuItem>
              </ListRowActions>
            </TableCell>
          </TableRow>
        ))}
      </ListPage>

      <PageSection
        title={t("Annual targets")}
        description={
          targets.data?.map((row) => `${t(row.kind_id)}: ${row.visits_per_year}`).join(" · ") ||
          t("Default target: one approved visit per establishment per year.")
        }
      >
        {permissions.includes("inspections.change_inspectiontarget") && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate();
            }}
          >
            <label className={labelClass}>
              <span>{t("Establishment type")}</span>
              <Select
                className="w-full"
                placeholder={t("Select")}
                value={targetKind}
                onChange={(value) => setTargetKind(String(value))}
                options={(types.data ?? []).map((row) => ({
                  value: row.code,
                  label: t(row.name),
                }))}
              />
            </label>
            <label className={labelClass}>
              <span>{t("Visits per year")}</span>
              <Input
                type="number"
                min="1"
                max="365"
                className="w-32"
                value={visits}
                onChange={(event) => setVisits(Number(event.target.value))}
              />
            </label>
            <Button type="submit" disabled={!targetKind || save.isPending}>
              {t("Save target")}
            </Button>
          </form>
        )}
      </PageSection>
    </div>
  );
}

export function WorkPage() {
  const { t } = useTranslation();
  const { permissions } = useSession();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useTablePageSize();
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState(false);
  const [siteSearch, setSiteSearch] = useState("");
  const [form, setForm] = useState({
    title: "",
    description: "",
    kind: "inspection",
    establishment: "",
    assignee: "",
    due_date: "",
  });
  const [resolving, setResolving] = useState<Task | null>(null);
  const [resolution, setResolution] = useState("");
  const canCreate = permissions.includes("inspections.add_inspectiontask");
  const canChange = permissions.includes("inspections.change_inspectiontask");
  const query = useQuery({
    queryKey: ["tasks", page, pageSize, status],
    queryFn: async () =>
      (
        await api.get<Page<Task>>("/tasks/", {
          params: { page, page_size: pageSize, status },
        })
      ).data,
  });
  const sites = useQuery({
    queryKey: ["task-sites", siteSearch],
    enabled: canCreate && siteSearch.length >= 2,
    queryFn: async () =>
      (
        await api.get<Page<Establishment>>("/establishments/", {
          params: { search: siteSearch, page_size: 10 },
        })
      ).data,
  });
  const employees = useQuery({
    queryKey: ["task-employees"],
    enabled: canCreate,
    queryFn: async () =>
      (await api.get<Page<Employee>>("/employees/", { params: { page_size: 100 } })).data,
  });
  const resetForm = () =>
    setForm({
      title: "",
      description: "",
      kind: "inspection",
      establishment: "",
      assignee: "",
      due_date: "",
    });
  const create = useMutation({
    mutationFn: () => api.post("/tasks/", form),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["tasks"] });
      resetForm();
      setSiteSearch("");
      setOpen(false);
    },
  });
  const update = useMutation({
    mutationFn: ({
      id,
      status: next,
      resolution: note,
    }: {
      id: number;
      status: string;
      resolution?: string;
    }) =>
      api.patch(`/tasks/${id}/`, {
        status: next,
        ...(note === undefined ? {} : { resolution: note }),
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["tasks"] });
      setResolving(null);
      setResolution("");
    },
  });

  const rows = query.data?.results ?? [];
  const count = query.data?.count ?? 0;
  const totalPages = pageCount(count, pageSize);
  const firstRowNumber = (page - 1) * pageSize + 1;

  return (
    <div>
      <ListPage
        title={t("Inspection work")}
        description={t("Assignments, complaints and follow-ups for inspection teams.")}
        onRefresh={() => void query.refetch()}
        refreshing={query.isFetching}
        icon={<ClipboardList aria-hidden="true" />}
        badge={<Badge variant="secondary">{count.toLocaleString()}</Badge>}
        actions={
          canCreate ? (
            <Button onClick={() => setOpen(true)}>
              <Plus aria-hidden="true" />
              {t("New assignment")}
            </Button>
          ) : undefined
        }
        search={
          <Select
            width="w-44"
            placeholder={t("All statuses")}
            value={status || "__all__"}
            onChange={(value) => {
              setStatus(value === "__all__" ? "" : String(value));
              setPage(1);
            }}
            options={[
              { value: "__all__", label: t("All statuses") },
              { value: "open", label: t("Open") },
              { value: "in_progress", label: t("In progress") },
              { value: "resolved", label: t("Resolved") },
            ]}
          />
        }
        head={
          <>
            <TableHead className="w-12">{t("#")}</TableHead>
            <TableHead>{t("Task")}</TableHead>
            <TableHead>{t("Establishment")}</TableHead>
            <TableHead>{t("Assignee")}</TableHead>
            <TableHead>{t("Due date")}</TableHead>
            <TableHead>{t("Status")}</TableHead>
            <TableHead className="w-12 text-end">
              <span className="sr-only">{t("Actions")}</span>
            </TableHead>
          </>
        }
        colSpan={7}
        loading={query.isPending}
        error={query.error ?? create.error ?? update.error}
        onRetry={() => void query.refetch()}
        empty={rows.length === 0}
        emptyMessage={t("No records found.")}
        tableClassName="min-w-[820px]"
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
        {rows.map((row, index) => (
          <TableRow key={row.id}>
            <TableCell className="text-muted-foreground tabular-nums">
              {firstRowNumber + index}
            </TableCell>
            <TableCell className="max-w-80 whitespace-normal">
              <span className="text-foreground block font-medium">{row.title}</span>
              <span className="text-muted-foreground block text-xs">{t(row.kind)}</span>
              {row.description && (
                <span className="text-muted-foreground mt-1 line-clamp-2 block text-xs">
                  {row.description}
                </span>
              )}
              {row.resolution && (
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t("Resolution")}: {row.resolution}
                </span>
              )}
            </TableCell>
            <TableCell>{row.establishment_name || "—"}</TableCell>
            <TableCell>{row.assignee_name || "—"}</TableCell>
            <TableCell>
              <SystemDateTime value={row.due_date} />
            </TableCell>
            <TableCell>
              <Badge variant={taskStatusVariant(row.status)}>{t(row.status)}</Badge>
            </TableCell>
            <TableCell className="text-end">
              <ListRowActions label={t("Actions")}>
                {canChange && row.status === "open" && (
                  <DropdownMenuItem
                    disabled={update.isPending}
                    onSelect={() => update.mutate({ id: row.id, status: "in_progress" })}
                  >
                    <Play aria-hidden="true" className="size-4" />
                    {t("Start work")}
                  </DropdownMenuItem>
                )}
                {canChange && row.status !== "resolved" && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setResolving(row);
                      setResolution(row.resolution ?? "");
                    }}
                  >
                    {t("Resolve…")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to={`/establishments?search=${encodeURIComponent(row.establishment_name)}`}>
                    {t("Open establishment")}
                  </Link>
                </DropdownMenuItem>
              </ListRowActions>
            </TableCell>
          </TableRow>
        ))}
      </ListPage>

      <AppDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) resetForm();
        }}
        title={t("Create assignment, complaint or follow-up")}
        size="lg"
      >
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <label className={labelClass}>
            <span>{t("Title")}</span>
            <Input
              required
              value={form.title}
              maxLength={250}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
            />
          </label>
          <label className={labelClass}>
            <span>{t("Kind")}</span>
            <Select
              className="w-full"
              value={form.kind}
              onChange={(value) => setForm({ ...form, kind: String(value) })}
              options={["inspection", "complaint", "follow_up"].map((kind) => ({
                value: kind,
                label: t(kind),
              }))}
            />
          </label>
          <div className="space-y-1 text-sm md:col-span-2">
            <span>{t("Search establishments")}</span>
            <Input
              value={siteSearch}
              onChange={(event) => {
                setSiteSearch(event.target.value);
                setForm({ ...form, establishment: "" });
              }}
            />
            <Select
              className="w-full"
              placeholder={t("Select")}
              value={form.establishment}
              onChange={(value) => setForm({ ...form, establishment: String(value) })}
              options={(sites.data?.results ?? []).map((site) => ({
                value: site.id,
                label: site.name,
              }))}
            />
          </div>
          <label className={labelClass}>
            <span>{t("Assignee")}</span>
            <Select
              className="w-full"
              placeholder={t("Select")}
              value={form.assignee}
              onChange={(value) => setForm({ ...form, assignee: String(value) })}
              options={(employees.data?.results ?? [])
                .filter((row) => row.is_active)
                .map((row) => ({
                  value: row.id,
                  label: row.display_name || row.email,
                }))}
            />
          </label>
          <label className={labelClass}>
            <span>{t("Due date")}</span>
            <Input
              type="date"
              required
              value={form.due_date}
              onChange={(event) => setForm({ ...form, due_date: event.target.value })}
            />
          </label>
          <label className={`${labelClass} md:col-span-2`}>
            <span>{t("Description")}</span>
            <Textarea
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                create.isPending ||
                !form.title ||
                !form.establishment ||
                !form.assignee ||
                !form.due_date
              }
            >
              {t("Create")}
            </Button>
          </div>
        </form>
      </AppDialog>

      <AppDialog
        open={Boolean(resolving)}
        onOpenChange={(next) => {
          if (!next) {
            setResolving(null);
            setResolution("");
          }
        }}
        title={resolving?.title ?? t("Resolve")}
        size="md"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (resolving) update.mutate({ id: resolving.id, status: "resolved", resolution });
          }}
        >
          <label className={labelClass}>
            <span>{t("Resolution notes")}</span>
            <Textarea value={resolution} onChange={(event) => setResolution(event.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setResolving(null)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={update.isPending || !resolution.trim()}>
              {t("Resolve")}
            </Button>
          </div>
        </form>
      </AppDialog>
    </div>
  );
}

export function UnmatchedPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useTablePageSize();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [selected, setSelected] = useState("");
  const query = useQuery({
    queryKey: ["unmatched", page, pageSize],
    queryFn: async () =>
      (
        await api.get<Page<Submission>>("/unmatched-submissions/", {
          params: { page, page_size: pageSize },
        })
      ).data,
  });
  const sites = useQuery({
    queryKey: ["resolve-sites", debouncedSearch],
    enabled: debouncedSearch.length >= 2,
    queryFn: async () =>
      (
        await api.get<Page<Establishment>>("/establishments/", {
          params: { search: debouncedSearch, page_size: 10 },
        })
      ).data,
  });
  const resolve = useMutation({
    mutationFn: (id: number) =>
      api.post(`/unmatched-submissions/${id}/`, { establishment_id: selected }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["unmatched"] }),
  });

  const rows = query.data?.results ?? [];
  const count = query.data?.count ?? 0;
  const totalPages = pageCount(count, pageSize);
  const firstRowNumber = (page - 1) * pageSize + 1;

  return (
    <ListPage
      title={t("Unmatched submissions")}
      description={t(
        "Resolve unknown entity identifiers so collected inspections appear in the correct establishment history.",
      )}
      onRefresh={() => void query.refetch()}
      refreshing={query.isFetching}
      icon={<Link2Off aria-hidden="true" />}
      search={
        <>
          <ListSearch
            value={search}
            onChange={(value) => {
              setSearch(value);
              setSelected("");
            }}
            placeholder={t("Search establishments")}
            label={t("Search establishments")}
          />
          <Select
            width="w-60"
            placeholder={t("Select establishment")}
            busy={sites.isFetching}
            value={selected || "__none__"}
            onChange={(value) => setSelected(value === "__none__" ? "" : String(value))}
            options={[
              { value: "__none__", label: t("Select establishment") },
              ...(sites.data?.results ?? []).map((row) => ({
                value: row.id,
                label: row.name,
              })),
            ]}
          />
        </>
      }
      head={
        <>
          <TableHead className="w-12">{t("#")}</TableHead>
          <TableHead>{t("Checklist")}</TableHead>
          <TableHead>{t("Submission ID")}</TableHead>
          <TableHead className="w-12 text-end">
            <span className="sr-only">{t("Actions")}</span>
          </TableHead>
        </>
      }
      colSpan={4}
      loading={query.isPending}
      error={query.error ?? resolve.error}
      onRetry={() => void query.refetch()}
      empty={rows.length === 0}
      emptyMessage={t("No unmatched submissions.")}
      tableClassName="min-w-[640px]"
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
      {rows.map((row, index) => (
        <TableRow key={row.id}>
          <TableCell className="text-muted-foreground tabular-nums">
            {firstRowNumber + index}
          </TableCell>
          <TableCell className="font-medium">
            <Link className="entity-link" to={`/submissions/${row.id}`}>
              {row.checklist_name}
            </Link>
          </TableCell>
          <TableCell className="font-mono text-xs">{row.submission_id}</TableCell>
          <TableCell className="text-end">
            <Button
              size="sm"
              variant="outline"
              disabled={!selected || resolve.isPending}
              onClick={() => resolve.mutate(row.id)}
            >
              {t("Connect")}
            </Button>
          </TableCell>
        </TableRow>
      ))}
    </ListPage>
  );
}

export function OperatingPage() {
  const { t } = useTranslation();
  const { permissions } = useSession();
  const [page, setPage] = useState(1);
  const status = useQuery({
    queryKey: ["operating-status"],
    queryFn: async () =>
      (
        await api.get<{ name: string; succeeded_at: string | null; error: string }[]>(
          "/operations/status/",
        )
      ).data,
    refetchInterval: 30000,
  });
  const audit = useQuery({
    queryKey: ["audit", page],
    enabled: permissions.includes("accounts.view_auditevent"),
    queryFn: async () =>
      (
        await api.get<
          Page<{
            id: number;
            action: string;
            actor_id: number | null;
            target: string;
            created_at: string;
          }>
        >("/audit/", { params: { page } })
      ).data,
  });
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">{t("Operating status")}</h1>
      {status.error && <p role="alert">{errorMessage(status.error)}</p>}
      {status.data?.map((row) => (
        <div key={row.name} className="rounded border p-4">
          <strong>{t(row.name)}</strong>
          <p>
            {t("Last successful sync")}:{" "}
            {row.succeeded_at ? new Date(row.succeeded_at).toLocaleString() : t("Never")}
          </p>
          {row.error && (
            <p role="alert" className="text-destructive">
              {t(row.error)}
            </p>
          )}
        </div>
      ))}
      {audit.data && (
        <>
          <h2 className="text-lg font-semibold">{t("Audit history")}</h2>
          {audit.data.results.map((row) => (
            <p className="border-b py-2 text-sm break-all" key={row.id}>
              {new Date(row.created_at).toLocaleString()} · {row.actor_id ?? t("System")} ·{" "}
              {row.action} · {row.target}
            </p>
          ))}
          <div className="flex gap-3">
            <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
              {t("Previous")}
            </Button>
            <Button disabled={!audit.data.next} onClick={() => setPage(page + 1)}>
              {t("Next")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
