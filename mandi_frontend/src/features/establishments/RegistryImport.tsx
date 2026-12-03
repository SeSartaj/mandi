import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Can } from "@/components/Can";
import { AppDialog } from "@/components/public/AppDialog";
import { Select } from "@/components/ui/custom/Select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage, type Establishment } from "@/lib/api";
import { notify } from "@/lib/notify";
import { useRegistryCatalog } from "./registry";

type Candidate = { id: string; name: string; details: { province?: string } };
export default function RegistryImport() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("licensing");
  const [kind, setKind] = useState("pharmacy");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [province, setProvince] = useState("");
  const [status, setStatus] = useState("");
  const [grade, setGrade] = useState("");
  const catalog = useRegistryCatalog();
  const client = useQueryClient();
  const navigate = useNavigate();
  const selectedSystem = catalog.data?.systems.find((item) => item.code === source);
  const types = catalog.data?.types.filter(
    (item) => !selectedSystem?.kinds?.length || selectedSystem.kinds.includes(item.code),
  );
  const sourceFilters =
    source === "survey"
      ? {
          ...(province ? { province } : {}),
          ...(status ? { status } : {}),
          ...(grade ? { grade } : {}),
        }
      : {};
  const candidates = useApiQuery<{ results: Candidate[]; has_next: boolean }>(
    ["registry-import", source],
    `/sources/${source}/`,
    { kind, search: query, page, ...sourceFilters },
    { enabled: open },
  );
  const mutation = useMutation({
    mutationFn: async (external_id: string) =>
      (await api.post<Establishment>("/registry/import/", { source, kind, external_id })).data,
    onSuccess: (data) => {
      notify.success(t("{{entity}} imported.", { entity: t("Establishment") }));
      client.invalidateQueries();
      setOpen(false);
      navigate(`/establishments/${data.id}`);
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });
  return (
    <Can permission="establishments.change_sourcelink">
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t("Import from registry")}
      </Button>
      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Import establishment")}
        description={t(
          "Import a local identity linked to its primary registry. Reimporting the same external ID returns the existing establishment.",
        )}
      >
        <div className="space-y-4">
          <div>
            <span>{t("Source system")}</span>
            <Select
              placeholder={t("Source system")}
              className="w-full"
              value={source}
              onChange={(value) => {
                const next = String(value);
                setSource(next);
                const nextSystem = catalog.data?.systems.find((item) => item.code === next);
                const allowed = catalog.data?.types.filter(
                  (item) => !nextSystem?.kinds?.length || nextSystem.kinds.includes(item.code),
                );
                if (allowed?.length && !allowed.some((item) => item.code === kind)) {
                  setKind(allowed[0].code);
                }
                setPage(1);
                mutation.reset();
              }}
              options={(catalog.data?.systems ?? [])
                .filter((item) => item.searchable !== false)
                .map((item) => ({ value: item.code, label: item.name }))}
            />
          </div>
          <div>
            <span>{t("Type")}</span>
            <Select
              placeholder={t("Type")}
              className="w-full"
              value={kind}
              onChange={(value) => {
                setKind(String(value));
                setPage(1);
                mutation.reset();
              }}
              options={(types ?? []).map((item) => ({ value: item.code, label: item.name }))}
            />
          </div>
          {source === "survey" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <span>{t("Province")}</span>
                <Select
                  placeholder={t("Province")}
                  className="w-full"
                  value={province}
                  onChange={(value) => {
                    setProvince(String(value));
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: t("All") },
                    ...(catalog.data?.provinces ?? []).map((item) => ({
                      value: item.name,
                      label: item.name_local || item.name,
                    })),
                  ]}
                />
              </div>
              <div>
                <span>{t("Status")}</span>
                <Select
                  placeholder={t("Status")}
                  className="w-full"
                  value={status}
                  onChange={(value) => {
                    setStatus(String(value));
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: t("All") },
                    { value: "ongoing", label: t("Ongoing") },
                    { value: "completed", label: t("Completed") },
                    { value: "rejected", label: t("Rejected") },
                  ]}
                />
              </div>
              <div>
                <span>{t("Grade")}</span>
                <Select
                  placeholder={t("Grade")}
                  className="w-full"
                  value={grade}
                  onChange={(value) => {
                    setGrade(String(value));
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: t("All") },
                    { value: "1", label: "1" },
                    { value: "2", label: "2" },
                    { value: "3", label: "3" },
                    { value: "none", label: t("None") },
                  ]}
                />
              </div>
            </div>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search);
              setPage(1);
            }}
          >
            <Input
              aria-label={t("Search registry")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search registry")}
            />
            <Button type="submit">{t("Search")}</Button>
          </form>
          {candidates.isFetching && <p>{t("Loading registry…")}</p>}
          {candidates.error && <p role="alert">{errorMessage(candidates.error)}</p>}
          {mutation.error && <p role="alert">{errorMessage(mutation.error)}</p>}
          {candidates.data?.results.map((item) => (
            <div className="flex items-center justify-between gap-3 border-b py-2" key={item.id}>
              <span>
                {item.name} · {item.details.province || t("Unknown province")}
                <small className="block">
                  {item.id}
                </small>
              </span>
              <Button
                disabled={mutation.isPending || candidates.isFetching}
                onClick={() => mutation.mutate(item.id)}
              >
                {t("Import")}
              </Button>
            </div>
          ))}
          {candidates.data?.results.length === 0 && <p>{t("No matching records.")}</p>}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={page === 1 || candidates.isFetching}
              onClick={() => setPage(page - 1)}
            >
              {t("Previous")}
            </Button>
            <Button
              variant="outline"
              disabled={!candidates.data?.has_next || candidates.isFetching}
              onClick={() => setPage(page + 1)}
            >
              {t("Next")}
            </Button>
          </div>
        </div>
      </AppDialog>
    </Can>
  );
}
