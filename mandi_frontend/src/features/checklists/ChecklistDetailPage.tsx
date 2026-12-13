import { ReviewStatusBadge } from "@/features/submissions/ReviewStatusBadge";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, ExternalLink, RefreshCw, Search } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { Can } from "@/components/Can";
import { PageSection } from "@/components/PageSection";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import AppTable from "@/components/public/AppTable";
import PageHeader from "@/components/public/PageHeader";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { DeploymentBadge } from "./DeploymentBadge";
import { Badge } from "@/components/ui/badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { pageCount } from "@/features/shared/labels";
import { useApiQuery } from "@/features/shared/api";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useListParams } from "@/hooks/useListParams";
import { SimpleDatePicker } from "@/components/ui/custom/CustomDatePickerType";
import { useSystemCalendar } from "@/hooks/use-system-calendar";
import { validDateRange } from "@/features/shared/dates";
import { useTablePageSize } from "@/hooks/useTablePageSize";
import type { Checklist, Page, Submission } from "@/lib/api";
import { api, errorMessage } from "@/lib/api";
import { useSession } from "@/lib/session";

function scoreVariant(percent: number | null | undefined) {
  if (percent === null || percent === undefined) return "secondary" as const;
  if (percent >= 85) return "default" as const;
  if (percent >= 60) return "secondary" as const;
  return "destructive" as const;
}

export default function ChecklistDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const client = useQueryClient();
  const session = useSession();
  const canSync = (session?.permissions ?? []).includes("inspections.deploy_checklist");
  const { params, update, page, setPage } = useListParams();
  const calendar = useSystemCalendar();
  const search = params.get("search") ?? "";
  const debouncedSearch = useDebouncedValue(search, 300);
  const dateFrom = params.get("date_from") ?? "";
  const dateTo = params.get("date_to") ?? "";
  const datesValid = validDateRange(dateFrom, dateTo);
  const [pageSize, setPageSize] = useTablePageSize();

  const checklist = useApiQuery<Checklist>(["checklist", id], `/checklists/${id}/`);
  const versions = useApiQuery<{ version: string; published_at: string | null }[]>(
    ["checklist-versions", id],
    `/checklists/${id}/versions/`,
    undefined,
    { enabled: checklist.data?.collection.status === "deployed" },
  );
  const submissions = useApiQuery<Page<Submission>>(
    ["checklist-submissions", id],
    `/checklists/${id}/collection-submissions/`,
    {
      search: debouncedSearch,
      date_from: dateFrom,
      date_to: datesValid ? dateTo : "",
      page,
      page_size: pageSize,
    },
    { enabled: datesValid },
  );

  const sync = useMutation({
    mutationFn: async () =>
      (await api.post("/integrations/collection/sync/", { checklist_id: Number(id) })).data,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["checklist-submissions", id] });
      client.invalidateQueries({ queryKey: ["checklist", id] });
    },
  });
  const runSync = sync.mutate;
  const autoSynced = useRef<string | undefined>(undefined);
  const deployed = checklist.data?.collection.status === "deployed";

  useEffect(() => {
    if (autoSynced.current === id || !canSync || !deployed) return;
    autoSynced.current = id;
    runSync();
  }, [canSync, deployed, runSync, id]);

  if (checklist.isPending) return <AppLoader label={t("Loading…")} className="py-16" />;
  if (checklist.error)
    return (
      <AppErrorState message={errorMessage(checklist.error)} onRetry={() => checklist.refetch()} />
    );

  const data = checklist.data!;
  const rows = submissions.data?.results ?? [];
  const count = submissions.data?.count ?? 0;
  const filtersActive = Boolean(search || dateFrom || dateTo);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<ClipboardCheck aria-hidden="true" />}
        title={data.name}
        badge={<DeploymentBadge status={data.collection.status} />}
        description={
          <div className="space-y-1">
            <div>{t("Checklist code")}: <code>{data.code}</code></div>
            {data.collection.form_id && data.collection.form_id !== data.code ? (
              <div>{t("ODK form ID")}: <code>{data.collection.form_id}</code></div>
            ) : null}
          </div>
        }
        actions={
          <Can permission="inspections.deploy_checklist">
            <Button
              variant="outline"
              disabled={sync.isPending || !data.collection.form_id}
              onClick={() => runSync()}
            >
              <RefreshCw />
              {sync.isPending ? t("Syncing…") : t("Sync submissions")}
            </Button>
          </Can>
        }
        menu={
          data.collection.url ? (
            <DropdownMenuItem asChild>
              <a href={data.collection.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" />
                {t("Open collection service")}
              </a>
            </DropdownMenuItem>
          ) : undefined
        }
      />

      {sync.error ? (
        <div role="alert" className="error-box">
          {errorMessage(sync.error)}
        </div>
      ) : null}

      <PageSection title={t("Submissions")}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="relative min-w-0 flex-1 basis-60">
              <Search className="text-muted-foreground absolute start-3 top-1/2 size-4 -translate-y-1/2" />
              <Input
                className="ps-9"
                value={search}
                onChange={(event) => {
                  update({ search: event.target.value }, true, true);
                }}
                aria-label={t("Search submissions")}
                placeholder={t("Search by establishment or submission id")}
              />
            </div>
            <SimpleDatePicker
              label={t("From date")}
              value={dateFrom}
              initialCalendar={calendar}
              saveInCalendar="miladi"
              onChange={(value) => update({ date_from: value })}
              containerClassName="w-full sm:w-44"
            />
            <SimpleDatePicker
              label={t("To date")}
              value={dateTo}
              initialCalendar={calendar}
              saveInCalendar="miladi"
              onChange={(value) => update({ date_to: value })}
              error={datesValid ? undefined : t("End date must be on or after start date.")}
              containerClassName="w-full sm:w-44"
            />
            {filtersActive ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  update({ search: "", date_from: "", date_to: "" });
                }}
              >
                {t("Clear filters")}
              </Button>
            ) : null}
          </div>

          {!datesValid ? (
            <div role="alert" className="error-box">
              {t("End date must be on or after start date.")}
            </div>
          ) : submissions.isPending ? (
            <AppLoader label={t("Loading…")} className="py-10" />
          ) : submissions.error ? (
            <AppErrorState
              message={errorMessage(submissions.error)}
              onRetry={() => submissions.refetch()}
            />
          ) : (
            <AppTable
              className="min-w-[560px]"
              pagination={{
                page,
                pageSize,
                totalPages: pageCount(count, pageSize),
                totalItems: count,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
              }}
            >
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Submitted")}</TableHead>
                  <TableHead>{t("Started")}</TableHead>
                  <TableHead>{t("Finished")}</TableHead>
                  <TableHead>{t("Establishment")}</TableHead>
                  <TableHead>{t("Form version")}</TableHead>
                  <TableHead>{t("Quality review")}</TableHead>
                  <TableHead>{t("Score")}</TableHead>
                  <TableHead>{t("Files")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((submission) => (
                  <TableRow
                    key={submission.id}
                    className="hover:bg-muted/50 relative cursor-pointer"
                  >
                    <TableCell>
                      <Link
                        className="entity-link focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                        to={`/submissions/${submission.id}`}
                      >
                        <SystemDateTime value={submission.submitted_at} includeTime />
                      </Link>
                    </TableCell>
                    <TableCell>
                      <SystemDateTime value={submission.entry?.started_at} includeTime />
                    </TableCell>
                    <TableCell>
                      <SystemDateTime value={submission.entry?.finished_at} includeTime />
                    </TableCell>
                    <TableCell>
                      {submission.establishment_id ? (
                        <Link
                          className="entity-link relative z-10"
                          to={`/establishments/${submission.establishment_id}`}
                        >
                          {submission.establishment_name ?? "—"}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{t("No establishment")}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {submission.form_version ? (
                        <code>{submission.form_version}</code>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <ReviewStatusBadge status={submission.review.status} />
                    </TableCell>
                    <TableCell>
                      {submission.scores?.percent === null ||
                      submission.scores?.percent === undefined ? (
                        <span className="text-muted-foreground">{t("No score")}</span>
                      ) : (
                        <Badge variant={scoreVariant(submission.scores.percent)}>
                          {submission.scores.percent}%
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{submission.attachments?.length ?? 0}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                      {filtersActive
                        ? t("No submissions match these filters.")
                        : t("No submissions yet. Press Sync submissions to pull new forms.")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </AppTable>
          )}
        </div>
      </PageSection>

      <PageSection
        title={t("Form versions")}
        description={t("Published versions of this form in the collection service.")}
      >
        {versions.isPending ? (
          <AppLoader label={t("Loading…")} className="py-6" />
        ) : versions.error ? (
          <AppErrorState
            message={errorMessage(versions.error)}
            onRetry={() => versions.refetch()}
          />
        ) : (versions.data ?? []).length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("No published versions yet. Deploy the form first.")}
          </p>
        ) : (
          <ul className="space-y-2">
            {(versions.data ?? []).map((item) => (
              <li key={item.version} className="flex flex-wrap items-center gap-3 text-sm">
                <code>{item.version}</code>
                {item.published_at ? (
                  <span className="text-muted-foreground">
                    <SystemDateTime value={item.published_at} includeTime />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </PageSection>
    </div>
  );
}
