import { CreateButton, CancelButton, DeleteButton } from "@/components/public/ActionButton";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ClipboardCheck,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderKanban,
  Rocket,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Can } from "@/components/Can";
import ListPage, { ListRowActions, ListSearch } from "@/components/public/ListPage";
import { AppDialog } from "@/components/public/AppDialog";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/custom/Select";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { DeploymentBadge } from "./DeploymentBadge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import ChecklistForm from "@/features/checklists/ChecklistForm";
import OdkProjectsDialog from "@/features/checklists/OdkProjectsDialog";
import { useApiQuery } from "@/features/shared/api";
import type { Checklist, OdkProject } from "@/lib/api";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

function structureConflict(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status === 409;
}

export default function ChecklistsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [deploying, setDeploying] = useState<Checklist | null>(null);
  const [deletingChecklist, setDeletingChecklist] = useState<Checklist | null>(null);
  const [editing, setEditing] = useState<Checklist | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [deployProject, setDeployProject] = useState<number | "">("");
  const checklists = useApiQuery<Checklist[]>(["checklists"], "/checklists/");
  const projects = useApiQuery<OdkProject[]>(
    ["odk-projects"],
    "/odk/projects/",
    {},
    { enabled: Boolean(deploying) },
  );
  const deploy = useMutation({
    mutationFn: ({ checklist, force }: { checklist: Checklist; force?: boolean }) =>
      api.post(`/checklists/${checklist.id}/deploy/`, {
        ...(deployProject ? { project_id: deployProject } : {}),
        ...(force ? { force: true } : {}),
      }),
    onSuccess: () => {
      notify.success(t("{{entity}} deployed.", { entity: t("Checklist") }));
      setDeploying(null);
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["checklists"] });
      client.invalidateQueries({ queryKey: ["form-checklists"] });
    },
  });
  const downloadXls = useMutation({
    mutationFn: async (checklist: Checklist) => {
      const response = await api.get(`/checklists/${checklist.id}/download/`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = checklist.xlsform?.split("/").pop() || "checklist.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onSuccess: () => notify.success(t("Download started.")),
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });
  const deleteChecklist = useMutation({
    mutationFn: (checklist: Checklist) => api.delete(`/checklists/${checklist.id}/`),
    onSuccess: (_response, checklist) => {
      notify.success(t("Test checklist and submissions deleted."));
      setDeletingChecklist(null);
      client.invalidateQueries({ queryKey: ["checklists"] });
      client.removeQueries({ queryKey: ["checklist", String(checklist.id)] });
      client.removeQueries({ queryKey: ["checklist-submissions", String(checklist.id)] });
      client.removeQueries({ queryKey: ["checklist-versions", String(checklist.id)] });
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });
  const downloadCsv = useMutation({
    mutationFn: async () => {
      const response = await api.get("/integrations/establishments.csv", {
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "establishments.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onSuccess: () => notify.success(t("Download started.")),
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const close = () => {
    setOpen(false);
    setEditing(null);
  };

  const rows = checklists.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = term
    ? rows.filter(
        (checklist) =>
          checklist.name.toLowerCase().includes(term) ||
          checklist.code.toLowerCase().includes(term) ||
          (checklist.xlsform ?? "").toLowerCase().includes(term),
      )
    : rows;
  const deployingId = deploy.isPending && deploy.variables ? deploy.variables.checklist.id : null;
  const mutationError = deploy.error ?? deleteChecklist.error ?? downloadCsv.error ?? downloadXls.error;

  return (
    <div className="space-y-6">
      <ListPage
        title={t("Checklists")}
        description={t("Inspection forms published to the collection service.")}
        onRefresh={() => void checklists.refetch()}
        refreshing={checklists.isFetching}
        icon={<ClipboardCheck aria-hidden="true" />}
        actions={
          <Can permission="inspections.add_checklist">
            <CreateButton
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
              label={t("Add checklist")}
            />
          </Can>
        }
        menu={
          <>
            <Can permission="establishments.view_establishment">
              <DropdownMenuItem
                disabled={downloadCsv.isPending}
                onSelect={() => downloadCsv.mutate()}
              >
                <Download className="size-4" aria-hidden="true" />
                {t("Download establishments CSV")}
              </DropdownMenuItem>
            </Can>
            <Can permission="inspections.deploy_checklist">
              <DropdownMenuItem onSelect={() => setProjectsOpen(true)}>
                <FolderKanban className="size-4" aria-hidden="true" />
                {t("ODK projects")}
              </DropdownMenuItem>
            </Can>
          </>
        }
        search={
          <ListSearch
            value={search}
            onChange={setSearch}
            placeholder={t("Search checklists")}
            label={t("Search checklists")}
          />
        }
        head={
          <>
            <TableHead className="w-12">{t("#")}</TableHead>
            <TableHead>{t("Name")}</TableHead>
            <TableHead>{t("Checklist code")}</TableHead>
            <TableHead>{t("XLSForm")}</TableHead>
            <TableHead>{t("Deployment")}</TableHead>
            <TableHead className="w-12 text-end">
              <span className="sr-only">{t("Actions")}</span>
            </TableHead>
          </>
        }
        colSpan={6}
        loading={checklists.isPending}
        error={checklists.error}
        onRetry={() => void checklists.refetch()}
        empty={filtered.length === 0}
        emptyMessage={t("No checklists yet.")}
        totalItems={filtered.length}
        tableClassName="min-w-[760px]"
      >
        {mutationError ? (
          <TableRow>
            <TableCell colSpan={6} className="p-0">
              <div role="alert" className="error-box m-3">
                {errorMessage(mutationError)}
              </div>
            </TableCell>
          </TableRow>
        ) : null}
        {filtered.map((checklist, index) => (
          <TableRow key={checklist.id}>
            <TableCell className="text-muted-foreground tabular-nums">{index + 1}</TableCell>
            <TableCell className="font-medium">
              <div className="flex items-center gap-2">
                <Link className="entity-link" to={`/checklists/${checklist.id}`}>
                  {checklist.name}
                </Link>
                {checklist.is_test && <Badge variant="outline">{t("Test")}</Badge>}
              </div>
            </TableCell>
            <TableCell>{checklist.code}</TableCell>
            <TableCell>
              {checklist.xlsform ? (
                <a
                  className="text-link"
                  href="#"
                  onClick={(event) => {
                    event.preventDefault();
                    downloadXls.mutate(checklist);
                  }}
                  target="_blank"
                  rel="noreferrer"
                >
                  <FileSpreadsheet className="size-4" />
                  {t("Download")}
                </a>
              ) : (
                "—"
              )}
            </TableCell>
            <TableCell>
              <div className="space-y-1">
                <DeploymentBadge status={checklist.collection.status} />
                {checklist.collection.deployed_at ? (
                  <small className="muted block">
                    <SystemDateTime value={checklist.collection.deployed_at} includeTime />
                  </small>
                ) : null}
                {checklist.collection.error ? (
                  <small className="text-destructive block max-w-72 whitespace-normal">
                    {checklist.collection.error}
                  </small>
                ) : null}
                {checklist.collection.url ? (
                  <a
                    className="text-link"
                    href={checklist.collection.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink className="size-4" />
                    {t("Open collection service")}
                  </a>
                ) : null}
              </div>
            </TableCell>
            <TableCell className="text-end">
              <ListRowActions label={t("Action")}>
                <Can permission="inspections.change_checklist">
                  <DropdownMenuItem
                    onSelect={() => {
                      setEditing(checklist);
                      setOpen(true);
                    }}
                  >
                    {t("Edit")}
                  </DropdownMenuItem>
                </Can>
                <Can permission="inspections.deploy_checklist">
                  <DropdownMenuItem
                    disabled={
                      !checklist.xlsform ||
                      deploy.isPending ||
                      checklist.collection.status === "deploying"
                    }
                    onSelect={() => {
                      deploy.reset();
                      setDeployProject(checklist.collection.project_id ?? "");
                      setDeploying(checklist);
                    }}
                  >
                    <Rocket className="size-4" aria-hidden="true" />
                    {deployingId === checklist.id ? t("Deploying…") : t("Deploy")}
                  </DropdownMenuItem>
                </Can>
                {checklist.is_test && (
                  <Can permission="inspections.delete_test_checklist">
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => {
                        deleteChecklist.reset();
                        setDeletingChecklist(checklist);
                      }}
                    >
                      {t("Delete test checklist")}
                    </DropdownMenuItem>
                  </Can>
                )}
              </ListRowActions>
            </TableCell>
          </TableRow>
        ))}
      </ListPage>

      <AppDialog
        open={Boolean(deploying)}
        onOpenChange={(value) => {
          if (!value && !deploy.isPending) setDeploying(null);
        }}
        title={t("Deploy checklist?")}
        description={t(
          "This will publish this checklist version to collection service. Review the name and version before continuing.",
        )}
        showCloseButton={!deploy.isPending}
        contentProps={{
          onEscapeKeyDown: (event) => {
            if (deploy.isPending) event.preventDefault();
          },
        }}
        footer={
          <>
            <CancelButton
              variant="secondary"
              disabled={deploy.isPending}
              onClick={() => setDeploying(null)}
            />
            <Button
              disabled={deploy.isPending}
              onClick={() => {
                if (deploying) deploy.mutate({ checklist: deploying });
              }}
            >
              {deploy.isPending ? t("Deploying…") : t("Deploy")}
            </Button>
          </>
        }
      >
        <p className="font-medium">{deploying?.name}</p>
        <div className="mt-4 space-y-1 text-sm">
          <span className="font-medium">{t("ODK project")}</span>
          <Select
            placeholder={t("ODK project")}
            className="w-full"
            value={deployProject}
            onChange={(value) => setDeployProject(value === "" ? "" : Number(value))}
            disabled={deploy.isPending}
            options={[
              { value: "", label: t("Default project") },
              ...(projects.data ?? [])
                .filter((project) => !project.archived)
                .map((project) => ({ value: project.id, label: project.name })),
            ]}
          />
        </div>
        {projects.error ? <p className="muted text-sm">{errorMessage(projects.error)}</p> : null}
        {deploy.error && (
          <div role="alert" className="error-box space-y-3">
            <p>{errorMessage(deploy.error)}</p>
            {structureConflict(deploy.error) ? (
              <>
                <p className="text-sm">
                  {t(
                    "Publishing anyway can make earlier submissions unreadable. Continue only if you accept that risk.",
                  )}
                </p>
                <Button
                  variant="destructive"
                  disabled={deploy.isPending}
                  onClick={() => {
                    if (deploying) deploy.mutate({ checklist: deploying, force: true });
                  }}
                >
                  {deploy.isPending ? t("Publishing…") : t("Publish anyway")}
                </Button>
              </>
            ) : null}
          </div>
        )}
      </AppDialog>

      <AppDialog
        open={Boolean(deletingChecklist)}
        onOpenChange={(value) => {
          if (!value && !deleteChecklist.isPending) setDeletingChecklist(null);
        }}
        title={t("Delete test checklist?")}
        description={t(
          "This permanently deletes the checklist and its submissions from Mandi. The ODK form and submissions move to Trash and are permanently purged after 30 days.",
        )}
        showCloseButton={!deleteChecklist.isPending}
        footer={
          <>
            <CancelButton
              variant="secondary"
              disabled={deleteChecklist.isPending}
              onClick={() => setDeletingChecklist(null)}
            />
            <DeleteButton
              disabled={deleteChecklist.isPending}
              loading={deleteChecklist.isPending}
              loadingLabel={t("Deleting…")}
              label={t("Delete checklist and submissions")}
              onClick={() => {
                if (deletingChecklist) deleteChecklist.mutate(deletingChecklist);
              }}
            />
          </>
        }
      >
        <p className="font-medium">{deletingChecklist?.name}</p>
      </AppDialog>

      <AppDialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
        title={editing ? t("Edit checklist") : t("Add checklist")}
        size="lg"
        contentClassName="max-h-[90vh] overflow-y-auto"
      >
        <ChecklistForm existing={editing ?? undefined} onClose={close} />
      </AppDialog>

      <OdkProjectsDialog open={projectsOpen} onOpenChange={setProjectsOpen} />
    </div>
  );
}
