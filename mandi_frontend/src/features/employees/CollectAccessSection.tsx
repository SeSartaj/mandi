import { useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  QrCode,
  RefreshCw,
} from "lucide-react";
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
  WebFormLinkEntry,
  WebFormPortalLink,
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

async function copyQrImage(qr: string) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Image clipboard is unavailable.");
  }
  const image = await (await fetch(qr)).blob();
  await navigator.clipboard.write([new ClipboardItem({ [image.type]: image })]);
}

function WebFormPortalCard({
  portal,
  compact = false,
}: {
  portal: WebFormPortalLink;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const urlId = useId();
  const url = portal.url ?? "";
  return (
    <article className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="font-semibold">{t("Employee web app")}</h3>
          <p className="text-muted-foreground text-xs">
            {t("{{count}} checklists in one web app", { count: portal.checklist_count })}
          </p>
        </div>
        {portal.qr ? (
          <img
            src={portal.qr}
            alt={t("Web app QR code")}
            className={
              compact
                ? "w-28 rounded border bg-white p-2"
                : "w-40 rounded border bg-white p-2"
            }
          />
        ) : (
          <QrCode className="text-muted-foreground size-10" />
        )}
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor={urlId}>
          {t("Web app link")}
        </label>
        <textarea
          id={urlId}
          aria-label={t("Web app link")}
          readOnly
          rows={2}
          dir="ltr"
          className="w-full resize-none rounded border p-2 text-left font-mono text-xs break-all"
          value={url}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!url}
          onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
        >
          <ExternalLink />
          {t("Open web app")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!portal.qr}
          onClick={async () => {
            try {
              await copyQrImage(portal.qr!);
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
          disabled={!url}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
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
  );
}

function WebFormLinkCard({ link }: { link: WebFormLinkEntry }) {
  const { t } = useTranslation();
  const urlId = useId();
  const url = link.url ?? "";
  return (
    <article className="space-y-3 rounded-xl border p-4 text-center">
      <h3 className="font-semibold">{link.checklist_name}</h3>
      {link.qr ? (
        <img
          src={link.qr}
          alt={t("Web form QR code")}
          className="mx-auto w-48 rounded border bg-white p-2"
        />
      ) : (
        <QrCode className="text-muted-foreground mx-auto size-12" />
      )}
      <div className="mx-auto max-w-xl">
        <label className="mb-1 block text-sm font-medium" htmlFor={urlId}>
          {t("Web form link")}
        </label>
        <textarea
          id={urlId}
          aria-label={t("Web form link")}
          readOnly
          rows={2}
          dir="ltr"
          className="w-full resize-none rounded border p-2 text-left font-mono text-xs break-all"
          value={url}
        />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!url}
          onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
        >
          <ExternalLink />
          {t("Open web form")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!link.qr}
          onClick={async () => {
            try {
              await copyQrImage(link.qr!);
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
          disabled={!url}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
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
  );
}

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
  const [newWebLinks, setNewWebLinks] = useState<WebFormLinkEntry[]>([]);
  const [newPortal, setNewPortal] = useState<WebFormPortalLink | null>(null);
  const [webFormError, setWebFormError] = useState<string | null>(null);
  const [qrLink, setQrLink] = useState<WebFormLinkEntry | null>(null);
  const [revokingCredential, setRevokingCredential] = useState<CollectorCredential | null>(null);
  const [reissueCredential, setReissueCredential] = useState<CollectorCredential | null>(null);
  const [reissuePlatform, setReissuePlatform] = useState("android");
  const [reissueAutosend, setReissueAutosend] = useState("off");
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
  const webLinks = useApiQuery<WebFormLinkEntry[]>(
    ["web-form-links", employee.id],
    `/employees/${employee.id}/web-form-links/`,
  );
  const portal = useApiQuery<WebFormPortalLink>(
    ["web-form-portal", employee.id],
    `/employees/${employee.id}/web-form-portal/`,
  );

  const revoke = useMutation({
    mutationFn: (target: { grant_id: number } | { credential_id: number }) =>
      api.delete(`/employees/${employee.id}/collection-access/`, {
        data: target,
      }),
    onSuccess: (_response, target) => {
      notify.success(t("credential_id" in target ? "ODK credential revoked." : "Checklist access removed."));
      setRevokingCredential(null);
      setNewCredentials([]);
      setNewWebLinks([]);
      setNewPortal(null);
      setWebFormError(null);
      setAdded([]);
      setUnchanged([]);
      client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
      client.invalidateQueries({ queryKey: ["web-form-links", employee.id] });
      client.invalidateQueries({ queryKey: ["web-form-portal", employee.id] });
      client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
      client.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const reissue = useMutation({
    mutationFn: (target: {
      credential_id: number;
      platform: string;
      autosend: string;
    }) =>
      api.post<NewCollectorCredential>(
        `/employees/${employee.id}/collection-access/${target.credential_id}/qr/`,
        { platform: target.platform, autosend: target.autosend },
      ),
    onSuccess: (response) => {
      setReissueCredential(null);
      setNewCredentials([response.data]);
      setNewWebLinks([]);
      setNewPortal(null);
      setWebFormError(null);
      setAdded([]);
      setUnchanged([]);
      notify.success(t("New QR code generated."));
      client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
      client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
    },
    onError: (requestError) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(requestError),
      }),
  });

  const createLink = useMutation({
    mutationFn: async (checklistId: number) => {
      const response = await api.post<WebFormLinkEntry[]>(
        `/employees/${employee.id}/web-form-links/`,
        { checklist_ids: [checklistId] },
      );
      return response.data;
    },
    onSuccess: (entries) => {
      notify.success(t("Web form link created."));
      client.invalidateQueries({ queryKey: ["web-form-links", employee.id] });
      client.invalidateQueries({ queryKey: ["web-form-portal", employee.id] });
      if (entries[0]?.url) setQrLink(entries[0]);
    },
    onError: (requestError) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(requestError),
      }),
  });

  const scopeChanged =
    restrictChecklistAccess !== employee.restrict_checklist_access ||
    JSON.stringify([...allowedChecklists].sort((a, b) => a - b)) !==
      JSON.stringify([...savedVisibleAllowedIds].sort((a, b) => a - b));
  const unchangedOutOfScopeCount = employee.restrict_checklist_access
    ? employee.allowed_checklists.filter((id) => !accessibleChecklistIds.has(id)).length
    : 0;
  const scopeSaveBlocked =
    scopeChanged && (grants.isPending || Boolean(grants.error));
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
  const webLinkByChecklist = useMemo(() => {
    const active = new Map<number, WebFormLinkEntry>();
    for (const entry of webLinks.data ?? []) {
      if (entry.url) active.set(entry.checklist_id, entry);
    }
    return active;
  }, [webLinks.data]);
  const error =
    grants.error ?? revoke.error ?? reissue.error ?? webLinks.error ?? portal.error ?? createLink.error;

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
      let webLinkEntries: WebFormLinkEntry[] = [];
      let webLinkError: string | null = null;
      if (provisionResult && provisionResult.added.length > 0) {
        try {
          webLinkEntries = (
            await api.post<WebFormLinkEntry[]>(`/employees/${employee.id}/web-form-links/`, {
              checklist_ids: provisionResult.added.map((item) => item.checklist_id),
            })
          ).data;
        } catch (requestError) {
          webLinkError = errorMessage(requestError);
        }
      }
      let portalLink: WebFormPortalLink | null = null;
      if (provisionResult) {
        try {
          portalLink = (
            await api.get<WebFormPortalLink>(
              `/employees/${employee.id}/web-form-portal/`,
            )
          ).data;
        } catch {
          portalLink = null;
        }
      }
      return { scopeUpdated, provisionResult, webLinkEntries, webLinkError, portalLink };
    },
    onSuccess: ({
      scopeUpdated,
      provisionResult,
      webLinkEntries,
      webLinkError,
      portalLink,
    }) => {
      notify.success(t("Access changes applied."));
      if (scopeUpdated) {
        client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
        client.invalidateQueries({ queryKey: ["employees"] });
        client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
        client.invalidateQueries({ queryKey: ["web-form-links", employee.id] });
        client.invalidateQueries({ queryKey: ["web-form-portal", employee.id] });
      }
      if (provisionResult) {
        setNewCredentials(provisionResult.credentials);
        setAdded(provisionResult.added);
        setUnchanged(provisionResult.unchanged);
        client.invalidateQueries({ queryKey: ["collector-access", employee.id] });
        client.invalidateQueries({ queryKey: ["web-form-links", employee.id] });
        client.invalidateQueries({ queryKey: ["web-form-portal", employee.id] });
        // Existing project credentials and the employee portal remain usable.
        // Show sharing instructions only when a new credential was issued.
        const newQrIssued = provisionResult.credentials.length > 0;
        setNewWebLinks(newQrIssued ? webLinkEntries : []);
        setNewPortal(newQrIssued ? portalLink : null);
        setWebFormError(newQrIssued ? webLinkError : null);
        if (webLinkError) {
          notify.error(t("ODK access was issued, but the web form link could not be created."), {
            description: webLinkError,
          });
        }
      } else {
        setNewCredentials([]);
        setAdded([]);
        setUnchanged([]);
        setNewWebLinks([]);
        setNewPortal(null);
        setWebFormError(null);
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
                    const webLink = webLinkByChecklist.get(checklist.id);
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
                            <div className="flex flex-wrap items-center gap-2">
                              {!inMandiScope ? (
                                <span className="text-muted-foreground text-xs">{t("Access will be removed when saved.")}</span>
                              ) : null}
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={revoke.isPending || applyAccess.isPending}
                                onClick={() => revoke.mutate({ grant_id: grant.grant_id })}
                              >
                                {t("Remove checklist access")}
                              </Button>
                              {webLink?.url ? (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      window.open(
                                        webLink.url!,
                                        "_blank",
                                        "noopener,noreferrer",
                                      )
                                    }
                                  >
                                    <ExternalLink />
                                    {t("Open web form")}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setQrLink(webLink)}
                                  >
                                    <QrCode />
                                    {t("Web form QR")}
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={
                                    !employee.is_active ||
                                    createLink.isPending ||
                                    webLinks.isPending
                                  }
                                  onClick={() => createLink.mutate(checklist.id)}
                                >
                                  <Link2 />
                                  {t("Create web form link")}
                                </Button>
                              )}
                            </div>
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
                applyAccess.isPending || revoke.isPending ||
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

        {(grants.data ?? []).length > 0 ? (
          <section className="space-y-3 rounded-xl border p-4">
            <div>
              <h3 className="text-sm font-semibold">{t("ODK project credentials")}</h3>
              <p className="text-muted-foreground text-xs">
                {t("The same QR connection stays active when checklists or establishment access change. Devices receive updates when they synchronize.")}
              </p>
            </div>
            <div className="divide-y rounded-lg border">
              {(grants.data ?? []).map((credential) => (
                <div key={`${credential.project_id}-${credential.remote_id}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div>
                    <p className="text-sm font-medium">{projectName(credential.project_id)}</p>
                    <p className="text-muted-foreground text-xs">
                      {t("{{count}} assigned checklists", { count: credential.checklists.length })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {credential.credential_id ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          revoke.isPending ||
                          reissue.isPending ||
                          applyAccess.isPending ||
                          !employee.is_active
                        }
                        onClick={() => {
                          setReissueCredential(credential);
                          setReissuePlatform("android");
                          setReissueAutosend("off");
                        }}
                      >
                        <QrCode />
                        {t("New QR code")}
                      </Button>
                    ) : null}
                    {credential.can_revoke && credential.credential_id ? (
                      <Button size="sm" variant="outline" disabled={revoke.isPending || applyAccess.isPending} onClick={() => setRevokingCredential(credential)}>
                        {t("Revoke credential")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">
              {t("Generate a new QR code to connect another device or after the previous QR was lost.")}
            </p>
            <p className="text-muted-foreground text-xs">
              {t("On existing Collect devices, use Exactly match server in Form management to download newly assigned checklists automatically.")}
            </p>
          </section>
        ) : null}

        <Dialog open={Boolean(reissueCredential)} onOpenChange={(open) => { if (!open && !reissue.isPending) setReissueCredential(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Generate new QR code?")}</DialogTitle>
              <DialogDescription>
                {t("This replaces the project credential and disconnects any device using the old QR code. The employee must scan the new QR code to reconnect.")}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm font-medium">{reissueCredential && projectName(reissueCredential.project_id)}</p>
            <div className="space-y-3">
              <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {t("Collector app")}
                <select
                  className="bg-background rounded-md border px-3 py-2 text-sm"
                  disabled={reissue.isPending}
                  value={reissuePlatform}
                  onChange={(event) => setReissuePlatform(event.target.value)}
                >
                  <option value="android">{t("Android (ODK Collect)")}</option>
                  <option value="ios">{t("iPhone (GIC Collect)")}</option>
                </select>
              </label>
              <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {t("Submission sending")}
                <select
                  className="bg-background rounded-md border px-3 py-2 text-sm"
                  disabled={reissue.isPending}
                  value={reissueAutosend}
                  onChange={(event) => setReissueAutosend(event.target.value)}
                >
                  {AUTOSEND_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <DialogFooter>
              <Button variant="secondary" disabled={reissue.isPending} onClick={() => setReissueCredential(null)}>
                {t("Cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={reissue.isPending || !reissueCredential?.credential_id}
                onClick={() => {
                  if (reissueCredential?.credential_id) {
                    reissue.mutate({
                      credential_id: reissueCredential.credential_id,
                      platform: reissuePlatform,
                      autosend: reissueAutosend,
                    });
                  }
                }}
              >
                {reissue.isPending ? t("Applying…") : t("Generate new QR code")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(revokingCredential)} onOpenChange={(open) => { if (!open && !revoke.isPending) setRevokingCredential(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("Revoke ODK credential?")}</DialogTitle>
              <DialogDescription>
                {t("This disconnects the employee from all checklists in this project. Use this only to retire a credential, for example after a device is lost. A new QR code is required to reconnect.")}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm font-medium">{revokingCredential && projectName(revokingCredential.project_id)}</p>
            <DialogFooter>
              <Button variant="secondary" disabled={revoke.isPending} onClick={() => setRevokingCredential(null)}>{t("Cancel")}</Button>
              <Button variant="destructive" disabled={revoke.isPending || !revokingCredential?.credential_id} onClick={() => {
                if (revokingCredential?.credential_id) revoke.mutate({ credential_id: revokingCredential.credential_id });
              }}>{t("Revoke credential")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <section className="space-y-3 rounded-xl border p-4">
          <div>
            <h3 className="text-sm font-semibold">{t("Employee web app")}</h3>
            <p className="text-muted-foreground text-xs">
              {t(
                "One link and QR code list every checklist assigned to this employee, with offline support and multi-form submission.",
              )}
            </p>
          </div>
          {portal.isPending ? (
            <AppLoader label={t("Loading…")} className="py-4" />
          ) : portal.error ? (
            <AppErrorState
              message={errorMessage(portal.error)}
              onRetry={() => portal.refetch()}
            />
          ) : portal.data?.url ? (
            <WebFormPortalCard portal={portal.data} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {t(
                "Grant checklist access first to create the employee web app link.",
              )}
            </p>
          )}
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
          open={
            newCredentials.length > 0 ||
            newWebLinks.length > 0 ||
            Boolean(newPortal?.url) ||
            Boolean(webFormError)
          }
          onOpenChange={(open) => {
            if (!open) {
              setNewCredentials([]);
              setNewWebLinks([]);
              setNewPortal(null);
              setWebFormError(null);
            }
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>
                {newCredentials.length > 0 ? t("Save ODK access") : t("Web form link")}
              </DialogTitle>
              <DialogDescription>
                {newCredentials.length > 0
                  ? t("The QR and URL are shown once. Save one now.")
                  : t("Share this link or QR code with the employee to collect in a browser.")}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {newCredentials.length > 0 ? (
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
              ) : null}
              {webFormError ? (
                <p role="alert" className="error-box">
                  {t("Web form link could not be created: {{error}}", {
                    error: webFormError,
                  })}
                </p>
              ) : null}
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
              {newPortal?.url ? (
                <section className="space-y-3">
                  <div>
                    <h3 className="font-semibold">{t("Employee web app")}</h3>
                    <p className="text-muted-foreground text-sm">
                      {t(
                        "One link and QR code list every checklist assigned to this employee, with offline support and multi-form submission.",
                      )}
                    </p>
                  </div>
                  <WebFormPortalCard portal={newPortal} compact />
                </section>
              ) : null}
              {newWebLinks.length > 0 ? (
                <section className="space-y-3">
                  <div>
                    <h3 className="font-semibold">{t("Web form links (browser)")}</h3>
                    <p className="text-muted-foreground text-sm">
                      {t(
                        "The employee can open this link in a browser or scan the QR code on a phone.",
                      )}
                    </p>
                  </div>
                  <div className="space-y-3">
                    {newWebLinks.map((link) => (
                      <WebFormLinkCard key={link.checklist_id} link={link} />
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setNewCredentials([]);
                  setNewWebLinks([]);
                  setNewPortal(null);
                  setWebFormError(null);
                }}
              >
                {t("I have saved it")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={Boolean(qrLink)}
          onOpenChange={(open) => {
            if (!open) setQrLink(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t("Web form QR")}</DialogTitle>
              <DialogDescription>
                {t("Share this link or QR code with the employee to collect in a browser.")}
              </DialogDescription>
            </DialogHeader>
            {qrLink ? <WebFormLinkCard link={qrLink} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setQrLink(null)}>
                {t("Close")}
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
