import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, KeyRound, QrCode, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PageSection } from "@/components/PageSection";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import type {
  Checklist,
  CollectionProjectDirectory,
  CollectorCredential,
  EmployeeDetail,
  GrantSummary,
  NewCollectorCredential,
  ProvisionResult,
} from "@/lib/api";

type Props = {
  employee: EmployeeDetail;
  checklists: Checklist[];
  checklistsLoading: boolean;
  projectNames: Map<number, string>;
  projectDirectory?: CollectionProjectDirectory;
};

const AUTOSEND_OPTIONS = [
  ["off", "Manual send"],
  ["wifi_only", "Auto-send on Wi-Fi only"],
  ["cellular_only", "Auto-send on mobile data only"],
  ["wifi_and_cellular", "Auto-send on Wi-Fi or mobile data"],
] as const;

export function CollectAccessSection({
  employee,
  checklists,
  checklistsLoading,
  projectNames,
  projectDirectory,
}: Props) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const accessibleChecklistIds = useMemo(
    () => new Set(checklists.map((checklist) => checklist.id)),
    [checklists],
  );
  const savedVisibleAllowedIds = useMemo(
    () => employee.allowed_checklists.filter((id) => accessibleChecklistIds.has(id)),
    [accessibleChecklistIds, employee.allowed_checklists],
  );
  const [selected, setSelected] = useState<number[]>([]);
  const [platform, setPlatform] = useState("android");
  const [autosend, setAutosend] = useState("off");
  const [newCredentials, setNewCredentials] = useState<NewCollectorCredential[]>([]);
  const [added, setAdded] = useState<GrantSummary[]>([]);
  const [unchanged, setUnchanged] = useState<GrantSummary[]>([]);
  const [restrictChecklistAccess, setRestrictChecklistAccess] = useState(
    employee.restrict_checklist_access,
  );
  const [allowedChecklists, setAllowedChecklists] = useState(savedVisibleAllowedIds);

  useEffect(() => {
    setRestrictChecklistAccess(employee.restrict_checklist_access);
    setAllowedChecklists(savedVisibleAllowedIds);
  }, [employee.restrict_checklist_access, savedVisibleAllowedIds]);

  const grants = useApiQuery<CollectorCredential[]>(
    ["collector-access", employee.id],
    `/employees/${employee.id}/collection-access/`,
  );

  const revoke = useMutation({
    mutationFn: (grantId: number) =>
      api.delete(`/employees/${employee.id}/collection-access/`, {
        data: { grant_id: grantId },
      }),
    onSuccess: () => {
      notify.success(t("Collection access revoked."));
      setNewCredentials([]);
      setAdded([]);
      setUnchanged([]);
      client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const scopeChanged =
    restrictChecklistAccess !== employee.restrict_checklist_access ||
    JSON.stringify([...allowedChecklists].sort((a, b) => a - b)) !==
      JSON.stringify([...savedVisibleAllowedIds].sort((a, b) => a - b));
  const unchangedOutOfScopeCount = employee.restrict_checklist_access
    ? employee.allowed_checklists.filter((id) => !accessibleChecklistIds.has(id)).length
    : 0;
  const hasActiveGrants = (grants.data ?? []).length > 0;
  const scopeSaveBlocked =
    scopeChanged && (hasActiveGrants || grants.isPending || Boolean(grants.error));
  const grantableIds = useMemo(
    () =>
      new Set(
        checklists
          .filter(
            (checklist) =>
              checklist.collection.provider === "odk" &&
              checklist.collection.status === "deployed" &&
              (!restrictChecklistAccess || allowedChecklists.includes(checklist.id)),
          )
          .map((checklist) => checklist.id),
      ),
    [allowedChecklists, checklists, restrictChecklistAccess],
  );
  const selectedInScope = selected.filter((id) => grantableIds.has(id));
  const activeProjectIds = new Set(grants.data?.map((credential) => credential.project_id));
  const createsQr = checklists.some(
    ({ id, collection }) =>
      selectedInScope.includes(id) &&
      (collection.project_id === null || !activeProjectIds.has(collection.project_id)),
  );
  const grantByChecklist = useMemo(() => {
    const active = new Map<number, GrantSummary>();
    for (const credential of grants.data ?? []) {
      for (const grant of credential.checklists) active.set(grant.checklist_id, grant);
    }
    return active;
  }, [grants.data]);
  const error = grants.error ?? revoke.error;

  const applyAccess = useMutation({
    mutationFn: async () => {
      let scopeUpdated = false;
      if (scopeChanged) {
        await api.patch(`/employees/${employee.id}/`, {
          restrict_checklist_access: restrictChecklistAccess,
          checklist_ids: allowedChecklists,
        });
        scopeUpdated = true;
      }

      let provisionResult: ProvisionResult | null = null;
      if (selectedInScope.length > 0) {
        try {
          provisionResult = (
            await api.post<ProvisionResult>(`/employees/${employee.id}/collection-access/`, {
              checklist_ids: selectedInScope,
              ...(createsQr ? { platform, autosend } : {}),
            })
          ).data;
        } catch (requestError) {
          if (scopeUpdated) {
            throw new Error(
              t("Checklist scope was saved, but ODK access could not be issued: {{error}}", {
                error: errorMessage(requestError),
              }),
            );
          }
          throw requestError;
        }
      }
      return { scopeUpdated, provisionResult };
    },
    onSuccess: ({ scopeUpdated, provisionResult }) => {
      notify.success(t("Access changes applied."));
      if (scopeUpdated) {
        client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
        client.invalidateQueries({ queryKey: ["employees"] });
      }
      if (provisionResult) {
        setNewCredentials(provisionResult.credentials);
        setAdded(provisionResult.added);
        setUnchanged(provisionResult.unchanged);
        client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
      }
      setSelected([]);
      setPlatform("android");
      setAutosend("off");
    },
    onError: (requestError) => {
      client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
      client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
      notify.error(t("Could not complete the action."), {
        description:
          requestError instanceof Error ? requestError.message : errorMessage(requestError),
      });
    },
  });

  const projectName = (projectId: number) =>
    projectNames.get(projectId) ?? t("ODK project {{id}}", { id: projectId });

  const toggle = (id: number) =>
    setSelected((current) => {
      const currentInScope = current.filter((item) => grantableIds.has(item));
      return currentInScope.includes(id)
        ? currentInScope.filter((item) => item !== id)
        : [...currentInScope, id];
    });

  const toggleAllowed = (id: number) =>
    setAllowedChecklists((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );

  return (
    <PageSection title={t("Checklist and ODK access")}>
      <div className="space-y-6">
        {projectDirectory && !projectDirectory.available ? (
          <p className="text-muted-foreground text-sm">
            {t("Project names are temporarily unavailable. Project IDs are shown instead.")}
          </p>
        ) : null}

        <section className="space-y-3 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t("Access by checklist")}</h3>
              <p className="text-muted-foreground text-xs">
                {t("Change both access columns, then apply the changes once.")}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={grants.isFetching}
              onClick={() => grants.refetch()}
            >
              <RefreshCw className={grants.isFetching ? "size-4 animate-spin" : "size-4"} />
              {t("Refresh")}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">{t("Restrict checklist access")}</p>
              <p className="text-muted-foreground text-xs">
                {t("When disabled, all checklists allowed by the employee's role are visible.")}
              </p>
            </div>
            <Switch
              checked={restrictChecklistAccess}
              onCheckedChange={setRestrictChecklistAccess}
              aria-label={t("Restrict checklist access")}
            />
          </div>
          {unchangedOutOfScopeCount > 0 ? (
            <p className="text-muted-foreground text-xs">
              {t("Existing checklist assignments outside your access are kept unchanged.")}
            </p>
          ) : null}

          {grants.isPending ? (
            <AppLoader label={t("Loading…")} className="py-6" />
          ) : grants.error ? (
            <AppErrorState message={errorMessage(grants.error)} onRetry={() => grants.refetch()} />
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[42rem] text-sm">
                <thead className="bg-muted/50 text-start">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start font-medium">
                      {t("Checklist")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-medium">
                      {t("Mandi access")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start font-medium">
                      {t("ODK Collect access")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {checklists.map((checklist) => {
                    const grant = grantByChecklist.get(checklist.id);
                    const isOdkDeployed =
                      checklist.collection.provider === "odk" &&
                      checklist.collection.status === "deployed";
                    const inMandiScope =
                      !restrictChecklistAccess || allowedChecklists.includes(checklist.id);

                    return (
                      <tr key={checklist.id}>
                        <th scope="row" className="px-4 py-3 text-start font-medium">
                          <span className="block">{checklist.name}</span>
                          <code className="text-muted-foreground text-xs">{checklist.code}</code>
                        </th>
                        <td className="px-4 py-3">
                          {restrictChecklistAccess ? (
                            <label className="inline-flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={allowedChecklists.includes(checklist.id)}
                                onChange={() => toggleAllowed(checklist.id)}
                              />
                              <span>{t("Allowed in Mandi")}</span>
                            </label>
                          ) : (
                            <span className="text-muted-foreground">{t("All checklists")}</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {grant ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={revoke.isPending}
                              onClick={() => revoke.mutate(grant.grant_id)}
                            >
                              {t("Revoke")}
                            </Button>
                          ) : isOdkDeployed && inMandiScope ? (
                            <label className="inline-flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={selectedInScope.includes(checklist.id)}
                                disabled={!employee.is_active}
                                onChange={() => toggle(checklist.id)}
                              />
                              <span>{t("Grant access")}</span>
                            </label>
                          ) : isOdkDeployed ? (
                            <span className="text-muted-foreground">
                              {t("Outside Mandi scope")}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              {t("Not deployed to ODK")}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {checklists.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="text-muted-foreground px-4 py-6 text-center">
                        {t("No checklists available.")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}

          {scopeSaveBlocked && hasActiveGrants ? (
            <p role="status" className="text-destructive text-sm">
              {t("Remove all active ODK Collect grants before saving a checklist scope change.")}
            </p>
          ) : null}
          {scopeChanged && (grants.isPending || grants.error) ? (
            <p role="status" className="text-muted-foreground text-sm">
              {t("Load active ODK access before changing checklist scope.")}
            </p>
          ) : null}
          {applyAccess.error ? (
            <p role="alert" className="error-box">
              {applyAccess.error instanceof Error
                ? applyAccess.error.message
                : errorMessage(applyAccess.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-end justify-end gap-3">
            {createsQr ? (
              <div className="me-auto space-y-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {t("Collector app")}
                    <select
                      className="bg-background rounded-md border px-3 py-2 text-sm"
                      disabled={applyAccess.isPending}
                      value={platform}
                      onChange={(event) => setPlatform(event.target.value)}
                    >
                      <option value="android">{t("Android (ODK Collect)")}</option>
                      <option value="ios">{t("iPhone (GIC Collect)")}</option>
                    </select>
                  </label>
                  <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {t("Submission sending")}
                    <select
                      className="bg-background rounded-md border px-3 py-2 text-sm"
                      disabled={applyAccess.isPending}
                      value={autosend}
                      onChange={(event) => setAutosend(event.target.value)}
                      aria-describedby={`odk-sending-help-${employee.id}`}
                    >
                      {AUTOSEND_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {t(label)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p id={`odk-sending-help-${employee.id}`} className="text-muted-foreground text-xs">
                  {t("Applies to all checklists in each new QR's project.")}
                </p>
              </div>
            ) : null}
            <Button
              disabled={
                (!scopeChanged && selectedInScope.length === 0) ||
                (selectedInScope.length > 0 && !employee.is_active) ||
                applyAccess.isPending ||
                scopeSaveBlocked ||
                checklistsLoading ||
                grants.isPending ||
                Boolean(grants.error)
              }
              onClick={() => applyAccess.mutate()}
            >
              <KeyRound />
              {applyAccess.isPending ? t("Applying…") : t("Apply access changes")}
            </Button>
          </div>
          {!employee.is_active ? (
            <p className="text-muted-foreground text-xs">
              {t("Activate the employee before creating collection access.")}
            </p>
          ) : null}
        </section>

        {added.length > 0 ? (
          <p role="status" className="text-sm">
            {t("Added to the existing credential:")}{" "}
            {added.map((item) => item.checklist_name).join(", ")}.
          </p>
        ) : null}
        {unchanged.length > 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("Already granted:")} {unchanged.map((item) => item.checklist_name).join(", ")}.
          </p>
        ) : null}

        <Dialog
          open={newCredentials.length > 0}
          onOpenChange={(open) => {
            if (!open) setNewCredentials([]);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t("Save ODK access")}</DialogTitle>
              <DialogDescription>
                {t("The QR and URL are shown once. Save one now.")}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div
                role="note"
                className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
              >
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700" />
                <div>
                  <p>{t("Scan it, take a photo, or note the URL before closing.")}</p>
                  <p className="font-medium">{t("Access stays active until revoked.")}</p>
                </div>
              </div>
              <div className="space-y-3">
                {newCredentials.map((credential) => (
                  <article
                    key={`${credential.project_id}-${credential.remote_id}`}
                    className="space-y-3 rounded-xl border p-4 text-center"
                  >
                    <h3 className="font-semibold">{projectName(credential.project_id)}</h3>
                    <p className="text-muted-foreground text-sm">
                      {credential.checklists.map((item) => item.checklist_name).join(", ")}
                    </p>
                    {credential.qr ? (
                      <img
                        src={credential.qr}
                        alt={t("ODK Collect settings QR code")}
                        className="mx-auto w-48 rounded border bg-white p-2"
                      />
                    ) : (
                      <QrCode className="text-muted-foreground mx-auto size-12" />
                    )}
                    <div className="mx-auto max-w-xl">
                      <label
                        className="mb-1 block text-sm font-medium"
                        htmlFor={`odk-url-${credential.project_id}`}
                      >
                        {t("Server URL")}
                      </label>
                      <textarea
                        id={`odk-url-${credential.project_id}`}
                        aria-label={t("ODK Collect server URL")}
                        readOnly
                        rows={2}
                        dir="ltr"
                        className="w-full resize-none rounded border p-2 text-left font-mono text-xs break-all"
                        value={credential.server_url}
                      />
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!credential.qr}
                        onClick={async () => {
                          try {
                            if (
                              !navigator.clipboard?.write ||
                              typeof ClipboardItem === "undefined"
                            ) {
                              throw new Error("Image clipboard is unavailable.");
                            }
                            const image = await (await fetch(credential.qr!)).blob();
                            await navigator.clipboard.write([
                              new ClipboardItem({ [image.type]: image }),
                            ]);
                            notify.success(t("QR code copied."));
                          } catch {
                            notify.error(t("Could not copy the QR code."));
                          }
                        }}
                      >
                        <Copy />
                        {t("Copy QR code")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(credential.server_url);
                            notify.success(t("URL copied."));
                          } catch {
                            notify.error(t("Could not copy the URL."));
                          }
                        }}
                      >
                        <Copy />
                        {t("Copy URL")}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setNewCredentials([])}>
                {t("I have saved it")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {error ? (
          <p role="alert" className="error-box">
            {errorMessage(error)}
          </p>
        ) : null}
      </div>
    </PageSection>
  );
}
