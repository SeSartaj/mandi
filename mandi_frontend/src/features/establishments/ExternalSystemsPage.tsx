import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListRestart, PlugZap, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import ListPage, { ListRowActions, ListSearch } from "@/components/public/ListPage";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

type SyncState = {
  kind_id: string;
  next_page: number;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string;
  counts: Record<string, number>;
};

type FullSync = {
  state: "pending" | "running" | "done" | "failed";
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  result: Record<string, number>;
  error: string;
};

type ExternalSystem = {
  code: string;
  name: string;
  adapter: string;
  configured: boolean;
  syncable: boolean;
  can_sync: boolean;
  states: SyncState[];
  full_sync: FullSync | null;
  linked_count: number;
  source_total: number | null;
  location_review: { provinces: number; districts: number };
};

type SystemsResponse = {
  enabled: boolean;
  interval: number;
  systems: ExternalSystem[];
};

type SyncResult = { busy?: boolean } & Record<string, number>;

function lastSync(system: ExternalSystem): string | null {
  const times = system.states
    .map((state) => state.last_success_at)
    .filter((value): value is string => Boolean(value));
  if (times.length === 0) return null;
  return times.sort().at(-1) ?? null;
}

function syncError(system: ExternalSystem): string | null {
  return system.states.find((state) => state.last_error)?.last_error ?? null;
}

export default function ExternalSystemsPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const query = useApiQuery<SystemsResponse>(
    ["registry-systems"],
    "/registry/systems/",
    {},
    // A queued complete sync is executed by the worker; poll to show progress.
    { refetchInterval: 10000 },
  );
  const sync = useMutation({
    mutationFn: async (code: string) =>
      (await api.post<SyncResult>(`/registry/systems/${code}/sync/`)).data,
    onSuccess: (result, code) => {
      const system = query.data?.systems.find((item) => item.code === code);
      if (result.busy) {
        notify.info(t("Sync already running."), { description: system?.name ?? code });
      } else {
        notify.success(
          t("Sync completed: {{created}} new, {{updated}} updated, {{failed}} failed.", {
            created: result.created ?? 0,
            updated: result.updated ?? 0,
            failed: result.failed ?? 0,
          }),
          { description: system?.name ?? code },
        );
      }
      void client.invalidateQueries({ queryKey: ["registry-systems"] });
      void client.invalidateQueries({ queryKey: ["registry-sync-status"] });
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });
  const fullSync = useMutation({
    mutationFn: async (code: string) =>
      (
        await api.post<{ state: string; requested_at: string; queued: boolean }>(
          `/registry/systems/${code}/full-sync/`,
        )
      ).data,
    onSuccess: (result, code) => {
      const system = query.data?.systems.find((item) => item.code === code);
      notify.info(
        result.queued
          ? t("Complete sync queued for {{system}}. The registry worker will start it shortly.", {
              system: system?.name ?? code,
            })
          : t("A complete sync is already queued or running."),
      );
      void client.invalidateQueries({ queryKey: ["registry-systems"] });
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  // Announce completion once, when the polled request changes state.
  const previousStates = useRef<Record<string, string | undefined>>({});
  useEffect(() => {
    for (const system of query.data?.systems ?? []) {
      const state = system.full_sync?.state;
      const previous = previousStates.current[system.code];
      if (state && previous && state !== previous) {
        if (state === "done") {
          notify.success(
            t("Complete sync finished: {{created}} new, {{updated}} updated, {{failed}} failed.", {
              created: system.full_sync?.result.created ?? 0,
              updated: system.full_sync?.result.updated ?? 0,
              failed: system.full_sync?.result.failed ?? 0,
            }),
            { description: system.name },
          );
        } else if (state === "failed") {
          notify.error(t("Complete sync failed."), { description: system.name });
        }
      }
      if (state) previousStates.current[system.code] = state;
    }
  }, [query.data, t]);

  const term = search.trim().toLowerCase();
  const systems = (query.data?.systems ?? []).filter(
    (system) =>
      !term || system.name.toLowerCase().includes(term) || system.code.toLowerCase().includes(term),
  );

  return (
    <ListPage
      title={t("External systems")}
      description={t("Systems Mandi can pull records from.")}
      onRefresh={() => void query.refetch()}
      refreshing={query.isFetching}
      icon={<PlugZap aria-hidden="true" />}
      badge={
        query.data ? (
          <Badge variant={query.data.enabled ? "default" : "secondary"}>
            {query.data.enabled ? t("Enabled") : t("Disabled")}
          </Badge>
        ) : undefined
      }
      search={
        <ListSearch
          value={search}
          onChange={setSearch}
          placeholder={t("Search systems")}
          label={t("Search systems")}
        />
      }
      head={
        <>
          <TableHead className="w-12">{t("#")}</TableHead>
          <TableHead>{t("System")}</TableHead>
          <TableHead>{t("Status")}</TableHead>
          <TableHead>{t("Last sync")}</TableHead>
          <TableHead className="w-12 text-end">
            <span className="sr-only">{t("Actions")}</span>
          </TableHead>
        </>
      }
      colSpan={5}
      loading={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
      empty={systems.length === 0}
      emptyMessage={t("No records found.")}
      totalItems={systems.length}
      tableClassName="min-w-[760px]"
    >
      {systems.map((system, index) => {
        const pending = sync.isPending && sync.variables === system.code;
        const syncedAt = lastSync(system);
        const error = syncError(system);
        const complete = system.full_sync;
        const completeActive = complete?.state === "pending" || complete?.state === "running";
        const completePending = fullSync.isPending && fullSync.variables === system.code;
        const reason = !system.syncable
          ? t("Direct sync is not available for this source.")
          : !system.can_sync
            ? t("You do not have permission to sync this system.")
            : undefined;
        return (
          <TableRow key={system.code}>
            <TableCell className="text-muted-foreground tabular-nums">{index + 1}</TableCell>
            <TableCell>
              <span className="font-medium">{system.name}</span>
              <code className="text-muted-foreground block text-xs">{system.code}</code>
            </TableCell>
            <TableCell className="max-w-96 whitespace-normal">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={system.configured ? "default" : "secondary"}>
                  {system.configured ? t("Configured") : t("Not configured")}
                </Badge>
                {pending && <Badge variant="blue">{t("Syncing…")}</Badge>}
                {completeActive && (
                  <Badge variant="orange">
                    {complete?.state === "pending" ? t("Queued") : t("Running…")}
                  </Badge>
                )}
                {!system.syncable && system.code === "archive" && (
                  <Badge variant="outline">{t("Derived from Licensing")}</Badge>
                )}
              </div>
              {error && (
                <span className="text-destructive mt-1 block text-xs" role="alert">
                  {error}
                </span>
              )}
              {system.syncable && (
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t("Linked in Mandi: {{count}}", { count: system.linked_count })}
                  {" · "}
                  {system.source_total === null
                    ? t("Source total unavailable")
                    : t("Last reported source total: {{count}}", { count: system.source_total })}
                </span>
              )}
              {(complete?.state === "done" || complete?.state === "failed") && (
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t("Full sync: {{created}} created, {{updated}} updated, {{failed}} failed.", {
                    created: complete.result.created ?? 0,
                    updated: complete.result.updated ?? 0,
                    failed: complete.result.failed ?? 0,
                  })}
                </span>
              )}
              {(system.location_review.provinces > 0 || system.location_review.districts > 0) && (
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t("Location review: {{provinces}} provinces, {{districts}} districts.", {
                    provinces: system.location_review.provinces,
                    districts: system.location_review.districts,
                  })}
                </span>
              )}
              {complete?.state === "failed" && (
                <span className="text-destructive mt-1 block text-xs" role="alert">
                  {t("Full sync failed.")}
                </span>
              )}
            </TableCell>
            <TableCell className="text-muted-foreground text-sm">
              {syncedAt ? <SystemDateTime value={syncedAt} includeTime /> : t("Never")}
            </TableCell>
            <TableCell className="text-end">
              <ListRowActions label={t("Actions")}>
                <DropdownMenuItem
                  disabled={!system.can_sync || sync.isPending || completeActive}
                  onSelect={() => sync.mutate(system.code)}
                >
                  <RefreshCw
                    className={cn("size-4", pending && "animate-spin")}
                    aria-hidden="true"
                  />
                  {pending ? t("Syncing…") : t("Sync now")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!system.can_sync || completeActive || completePending || sync.isPending}
                  onSelect={() => fullSync.mutate(system.code)}
                >
                  <ListRestart
                    className={cn("size-4", (completeActive || completePending) && "animate-spin")}
                    aria-hidden="true"
                  />
                  {t("Complete sync")}
                </DropdownMenuItem>
                {reason && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled>{reason}</DropdownMenuItem>
                  </>
                )}
              </ListRowActions>
            </TableCell>
          </TableRow>
        );
      })}
    </ListPage>
  );
}
