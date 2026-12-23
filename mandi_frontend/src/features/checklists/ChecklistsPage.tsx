import { CreateButton, CancelButton, DeleteButton } from "@/components/public/ActionButton";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ClipboardCheck,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderKanban,
  Rocket,
  Undo2,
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

function DeploymentErrorDetails({ message }: { message: string }) {
  const { t } = useTranslation();
  return (
    <details className="min-w-0 text-sm">
      <summary className="cursor-pointer font-medium">{t("View error details")}</summary>
      <p className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
        {message}
      </p>
    </details>
  );
}

export default function ChecklistsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [deploying, setDeploying] = useState<Checklist | null>(null);
  const [undoingChecklist, setUndoingChecklist] = useState<Checklist | null>(null);
  const [deploymentError, setDeploymentError] = useState<Checklist | null>(null);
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
    onError: () => notify.error(t("Deployment failed")),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["checklists"] });
      client.invalidateQueries({ queryKey: ["form-checklists"] });
      client.invalidateQueries({ queryKey: ["checklist"] });
      client.invalidateQueries({ queryKey: ["checklist-versions"] });
    },
  });
  const undoDeployment = useMutation({
    mutationFn: ({ checklist, force }: { checklist: Checklist; force?: boolean }) =>
      api.post(`/checklists/${checklist.id}/undo-deployment/`, { force: Boolean(force) }),
    onSuccess: () => {
      notify.success(t("Checklist deployment restored."));
      setUndoingChecklist(null);
    },
    onError: () => notify.error(t("Could not complete the action.")),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["checklists"] });
      client.invalidateQueries({ queryKey: ["form-checklists"] });
      client.invalidateQueries({ queryKey: ["checklist"] });
      client.invalidateQueries({ queryKey: ["checklist-versions"] });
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
  const failedDeployment = rows.find(
    (checklist) => checklist.id === deploying?.id && checklist.collection.status === "failed",
  );
  const openUndo = (checklist: Checklist) => {
    undoDeployment.reset();
    setDeploymentError(null);
    setUndoingChecklist(checklist);
  };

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
                {checklist.collection.error.startsWith("The form's structure differs") && (
                  <small className="text-destructive block">{t("Form structure changed")}</small>
                )}
                {checklist.collection.error ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-destructive"
                    onClick={() => setDeploymentError(checklist)}
                  >
                    {t("View error details")}
                  </Button>
                ) : null}
                {checklist.collection.status === "failed" && (
                  <Can permission="inspections.deploy_checklist">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex w-fit"
                      disabled={undoDeployment.isPending || deploy.isPending}
                      onClick={() => openUndo(checklist)}
                    >
                      <Undo2 className="size-4" aria-hidden="true" />
                      {t("Undo failed deployment")}
                    </Button>
                  </Can>
                )}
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
                  {["failed", "deployed"].includes(checklist.collection.status) && (
                    <DropdownMenuItem
                      disabled={undoDeployment.isPending || deploy.isPending}
                      onSelect={() => openUndo(checklist)}
                    >
                      <Undo2 className="size-4" aria-hidden="true" />
                      {t(checklist.collection.status === "failed" ? "Undo failed deployment" : "Undo latest deployment")}
                    </DropdownMenuItem>
                  )}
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
            <p className="font-medium">{t(structureConflict(deploy.error) ? "Form structure changed" : "Deployment failed")}</p>
            <DeploymentErrorDetails message={errorMessage(deploy.error)} />
            {failedDeployment && (
              <Button
                variant="outline"
                disabled={deploy.isPending || undoDeployment.isPending}
                onClick={() => {
                  setDeploying(null);
                  deploy.reset();
                  openUndo(failedDeployment);
                }}
              >
                <Undo2 className="size-4" aria-hidden="true" />
                {t("Undo failed deployment")}
              </Button>
            )}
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
        open={Boolean(deploymentError)}
        onOpenChange={(value) => { if (!value) setDeploymentError(null); }}
        title={t("Deployment error")}
        description={deploymentError?.name}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeploymentError(null)}>{t("Close")}</Button>
            {deploymentError?.collection.status === "failed" && (
              <Can permission="inspections.deploy_checklist">
                <Button onClick={() => openUndo(deploymentError)} disabled={undoDeployment.isPending || deploy.isPending}>
                  <Undo2 className="size-4" aria-hidden="true" />
                  {t("Undo failed deployment")}
                </Button>
              </Can>
            )}
          </>
        }
      >
        <p className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] select-text text-sm">
          {deploymentError?.collection.error}
        </p>
      </AppDialog>

      <AppDialog
        open={Boolean(undoingChecklist)}
        onOpenChange={(value) => {
          if (!value && !undoDeployment.isPending) {
            setUndoingChecklist(null);
            undoDeployment.reset();
          }
        }}
        title={t(undoingChecklist?.collection.status === "failed" ? "Undo failed deployment?" : "Undo latest deployment?")}
        description={t(
          "If the last attempt did not publish, Mandi will remove its draft and clear the error. If no version has ever been published, Mandi will move the unpublished form to Trash. If it did publish, Mandi will publish the previous form version as a new version. Existing submissions are kept.",
        )}
        showCloseButton={!undoDeployment.isPending}
        footer={
          <>
            <CancelButton
              variant="secondary"
              disabled={undoDeployment.isPending}
              onClick={() => {
                setUndoingChecklist(null);
                undoDeployment.reset();
              }}
            />
            {undoDeployment.error && structureConflict(undoDeployment.error) ? (
              <Button
                variant="destructive"
                disabled={undoDeployment.isPending}
                onClick={() => {
                  if (undoingChecklist)
                    undoDeployment.mutate({ checklist: undoingChecklist, force: true });
                }}
              >
                {undoDeployment.isPending ? t("Restoring…") : t("Restore anyway")}
              </Button>
            ) : (
              <Button
                variant="destructive"
                disabled={undoDeployment.isPending}
                onClick={() => {
                  if (undoingChecklist)
                    undoDeployment.mutate({ checklist: undoingChecklist });
                }}
              >
                {undoDeployment.isPending ? t("Restoring…") : t("Undo deployment")}
              </Button>
            )}
          </>
        }
      >
        {undoingChecklist ? <p className="font-medium">{undoingChecklist.name}</p> : null}
        <p className="text-muted-foreground text-sm">
          {t("If a published version exists, the uploaded XLSForm will be replaced by the restored version.")}
        </p>
        {undoDeployment.error ? (
          <div role="alert" className="error-box mt-4">
            <p className="font-medium">{t("Could not complete the action.")}</p>
            <DeploymentErrorDetails message={errorMessage(undoDeployment.error)} />
            {structureConflict(undoDeployment.error) ? (
              <p className="mt-2 text-sm">
                {t(
                  "The restored form has structural changes that could affect how older submissions are read. Continue only if you accept that risk.",
                )}
              </p>
            ) : null}
          </div>
        ) : null}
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
