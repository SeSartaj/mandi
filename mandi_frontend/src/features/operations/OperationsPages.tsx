import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  api,
  errorMessage,
  type Page,
  type Establishment,
  type Employee,
  type Submission,
} from "@/lib/api";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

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

export function CoveragePage() {
  const { t } = useTranslation();
  const [year, setYear] = useState(new Date().getFullYear());
  const [search, setSearch] = useState("");
  const [never, setNever] = useState(false);
  const [page, setPage] = useState(1);
  const [targetKind, setTargetKind] = useState("");
  const [visits, setVisits] = useState(1);
  const { permissions } = useSession();
  const client = useQueryClient();
  const params = { year, search, page, never_inspected: never ? "1" : "0" };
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
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">{t("Inspection coverage")}</h1>
      <p>
        {t(
          "Submitted and approved visits are counted separately. Rejected submissions do not satisfy coverage targets.",
        )}
      </p>
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <label className={labelClass}>
          <span>{t("Year")}</span>
          <Input
            type="number"
            min="2000"
            max="2200"
            value={year}
            onChange={(e) => {
              setYear(Number(e.target.value));
              setPage(1);
            }}
          />
        </label>
        <label className={labelClass}>
          <span>{t("Search")}</span>
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={never}
            onChange={(e) => {
              setNever(e.target.checked);
              setPage(1);
            }}
          />{" "}
          {t("Never inspected this year")}
        </label>
        {["csv", "xlsx"].map((format) => (
          <Button
            key={format}
            variant="outline"
            disabled={download.isPending}
            onClick={() => download.mutate(format)}
          >
            {t("Export")} {format.toUpperCase()}
          </Button>
        ))}
        <Button variant="outline" onClick={() => window.print()}>
          {t("Print current page")}
        </Button>
      </div>
      {(query.error || download.error || save.error) && (
        <p role="alert">{errorMessage(query.error || download.error || save.error)}</p>
      )}
      {query.isPending && <p>{t("Loading…")}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-start text-sm">
          <thead>
            <tr>
              {[
                "Establishment",
                "Province",
                "Submitted",
                "Approved",
                "Target",
                "Remaining",
                "Last visit",
              ].map((label) => (
                <th className="border-b p-3 text-start" key={label}>
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {query.data?.results.map((row) => (
              <tr key={row.id}>
                <td className="border-b p-3">
                  <Link className="underline" to={`/establishments/${row.id}`}>
                    {row.name}
                  </Link>
                </td>
                <td>{row.province}</td>
                <td>{row.submitted}</td>
                <td>{row.approved}</td>
                <td>{row.target}</td>
                <td>{row.remaining}</td>
                <td>{row.last_visit ? new Date(row.last_visit).toLocaleDateString() : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {query.data?.count === 0 && <p>{t("No records found.")}</p>}
      <div className="flex items-center gap-3 print:hidden">
        <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
          {t("Previous")}
        </Button>
        <span>
          {page} · {query.data?.count ?? 0} {t("records")}
        </span>
        <Button variant="outline" disabled={!query.data?.next} onClick={() => setPage(page + 1)}>
          {t("Next")}
        </Button>
      </div>
      <h2 className="text-lg font-semibold">{t("Annual targets")}</h2>
      <p>
        {targets.data?.map((row) => `${t(row.kind_id)}: ${row.visits_per_year}`).join(" · ") ||
          t("Default target: one approved visit per establishment per year.")}
      </p>
      {permissions.includes("inspections.change_inspectiontarget") && (
        <form
          className="flex flex-wrap items-end gap-3 print:hidden"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label className={labelClass}>
            <span>{t("Establishment type")}</span>
            <select
              className="rounded border p-2"
              required
              value={targetKind}
              onChange={(e) => setTargetKind(e.target.value)}
            >
              <option value="">{t("Select")}</option>
              {types.data?.map((row) => (
                <option key={row.code} value={row.code}>
                  {t(row.name)}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            <span>{t("Visits per year")}</span>
            <Input
              type="number"
              min="1"
              max="365"
              value={visits}
              onChange={(e) => setVisits(Number(e.target.value))}
            />
          </label>
          <Button type="submit" disabled={save.isPending}>
            {t("Save target")}
          </Button>
        </form>
      )}
    </section>
  );
}

export function WorkPage() {
  const { t } = useTranslation();
  const { permissions } = useSession();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({
    title: "",
    description: "",
    kind: "inspection",
    establishment: "",
    assignee: "",
    due_date: "",
  });
  const [resolution, setResolution] = useState<Record<number, string>>({});
  const canCreate = permissions.includes("inspections.add_inspectiontask");
  const query = useQuery({
    queryKey: ["tasks", page],
    queryFn: async () => (await api.get<Page<Task>>("/tasks/", { params: { page } })).data,
  });
  const sites = useQuery({
    queryKey: ["task-sites", search],
    enabled: canCreate && search.length >= 2,
    queryFn: async () =>
      (await api.get<Page<Establishment>>("/establishments/", { params: { search } })).data,
  });
  const employees = useQuery({
    queryKey: ["task-employees"],
    enabled: canCreate,
    queryFn: async () =>
      (await api.get<Page<Employee>>("/employees/", { params: { page_size: 100 } })).data,
  });
  const create = useMutation({
    mutationFn: () => api.post("/tasks/", form),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["tasks"] });
      setForm({
        title: "",
        description: "",
        kind: "inspection",
        establishment: "",
        assignee: "",
        due_date: "",
      });
    },
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      api.patch(`/tasks/${id}/`, { status, resolution: resolution[id] || "" }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["tasks"] }),
  });
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">{t("Inspection work")}</h1>
      {(query.error || create.error || update.error) && (
        <p role="alert">{errorMessage(query.error || create.error || update.error)}</p>
      )}
      {canCreate && (
        <details className="rounded-lg border p-4">
          <summary>{t("Create assignment, complaint or follow-up")}</summary>
          <form
            className="mt-4 grid gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <label className={labelClass}>
              <span>{t("Title")}</span>
              <Input
                required
                value={form.title}
                maxLength={250}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label className={labelClass}>
              <span>{t("Kind")}</span>
              <select
                className="w-full rounded border p-2"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value })}
              >
                {["inspection", "complaint", "follow_up"].map((kind) => (
                  <option key={kind} value={kind}>
                    {t(kind)}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              <span>{t("Search establishments")}</span>
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setForm({ ...form, establishment: "" });
                }}
              />
              <select
                className="w-full rounded border p-2"
                required
                value={form.establishment}
                onChange={(e) => setForm({ ...form, establishment: e.target.value })}
              >
                <option value="">{t("Select")}</option>
                {sites.data?.results.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              <span>{t("Assignee")}</span>
              <select
                className="w-full rounded border p-2"
                required
                value={form.assignee}
                onChange={(e) => setForm({ ...form, assignee: e.target.value })}
              >
                <option value="">{t("Select")}</option>
                {employees.data?.results
                  .filter((row) => row.is_active)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.display_name || row.email}
                    </option>
                  ))}
              </select>
            </label>
            <label className={labelClass}>
              <span>{t("Due date")}</span>
              <Input
                type="date"
                required
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
              />
            </label>
            <label className={labelClass}>
              <span>{t("Description")}</span>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </label>
            <Button type="submit" disabled={create.isPending}>
              {t("Create")}
            </Button>
          </form>
        </details>
      )}
      {query.isPending && <p>{t("Loading…")}</p>}
      {query.data?.results.map((row) => (
        <article key={row.id} className="space-y-3 rounded-lg border p-4">
          <h2 className="font-semibold">{row.title}</h2>
          <p>
            {row.establishment_name} · {row.assignee_name} · {row.due_date} · {t(row.status)}
          </p>
          <p className="whitespace-pre-wrap">{row.description}</p>
          {row.status !== "resolved" && (
            <>
              <label className={labelClass}>
                <span>{t("Resolution notes")}</span>
                <Textarea
                  value={resolution[row.id] || ""}
                  onChange={(e) => setResolution({ ...resolution, [row.id]: e.target.value })}
                />
              </label>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={update.isPending}
                  onClick={() => update.mutate({ id: row.id, status: "in_progress" })}
                >
                  {t("Start work")}
                </Button>
                <Button
                  disabled={update.isPending || !resolution[row.id]?.trim()}
                  onClick={() => update.mutate({ id: row.id, status: "resolved" })}
                >
                  {t("Resolve")}
                </Button>
              </div>
            </>
          )}
          {row.resolution && <p>{row.resolution}</p>}
        </article>
      ))}
      {query.data?.count === 0 && <p>{t("No records found.")}</p>}
      <div className="flex gap-3">
        <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
          {t("Previous")}
        </Button>
        <Button disabled={!query.data?.next} onClick={() => setPage(page + 1)}>
          {t("Next")}
        </Button>
      </div>
    </section>
  );
}

export function UnmatchedPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const query = useQuery({
    queryKey: ["unmatched", page],
    queryFn: async () =>
      (await api.get<Page<Submission>>("/unmatched-submissions/", { params: { page } })).data,
  });
  const sites = useQuery({
    queryKey: ["resolve-sites", search],
    enabled: search.length >= 2,
    queryFn: async () =>
      (await api.get<Page<Establishment>>("/establishments/", { params: { search } })).data,
  });
  const resolve = useMutation({
    mutationFn: (id: number) =>
      api.post(`/unmatched-submissions/${id}/`, { establishment_id: selected }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["unmatched"] }),
  });
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">{t("Unmatched submissions")}</h1>
      <p>
        {t(
          "Resolve unknown entity identifiers so collected inspections appear in the correct establishment history.",
        )}
      </p>
      <label className={labelClass}>
        <span>{t("Search establishments")}</span>
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSelected("");
          }}
        />
      </label>
      <label className={labelClass}>
        <span>{t("Establishment")}</span>
        <select
          className="w-full rounded border p-2"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{t("Select")}</option>
          {sites.data?.results.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {(query.error || resolve.error) && (
        <p role="alert">{errorMessage(query.error || resolve.error)}</p>
      )}
      {query.data?.results.map((row) => (
        <article
          className="flex items-center justify-between gap-3 rounded border p-4"
          key={row.id}
        >
          <Link to={`/submissions/${row.id}`} className="underline">
            {row.checklist_name} · {row.submission_id}
          </Link>
          <Button disabled={!selected || resolve.isPending} onClick={() => resolve.mutate(row.id)}>
            {t("Connect")}
          </Button>
        </article>
      ))}
      {query.data?.count === 0 && <p>{t("No unmatched submissions.")}</p>}
      <div className="flex gap-3">
        <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
          {t("Previous")}
        </Button>
        <Button disabled={!query.data?.next} onClick={() => setPage(page + 1)}>
          {t("Next")}
        </Button>
      </div>
    </section>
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
