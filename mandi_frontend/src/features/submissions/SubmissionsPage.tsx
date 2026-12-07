import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Filter,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { PageSection } from "@/components/PageSection";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { Select } from "@/components/ui/custom/Select";
import AppTable from "@/components/public/AppTable";
import AppTitle from "@/components/public/AppTitle";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTableColumnSettings } from "@/components/ui/data-table-column-settings";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SimpleDatePicker } from "@/components/ui/custom/CustomDatePickerType";
import { useEstablishmentKinds } from "@/features/establishments/registry";
import { useApiQuery } from "@/features/shared/api";
import { validDateRange } from "@/features/shared/dates";
import { choiceLabel, pageCount } from "@/features/shared/labels";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useListParams } from "@/hooks/useListParams";
import { useSystemCalendar } from "@/hooks/use-system-calendar";
import { useTablePageSize } from "@/hooks/useTablePageSize";
import { useLocaleStore } from "@/store/locale";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { REVIEW_LABELS } from "./review-status";
import SubmissionComparison from "./SubmissionComparison";
import {
  api,
  errorMessage,
  type Checklist,
  type ChecklistQuestion,
  type Page,
  type Submission,
} from "@/lib/api";

const SubmissionLocationMap = lazy(() => import("./SubmissionLocationMap"));

const BASE_COLUMNS = [
  "__submitted",
  "__submitter",
  "__duration",
  "__establishment",
  "__kind",
  "__checklist",
  "__score",
  "__review",
] as const;

type BaseColumn = (typeof BASE_COLUMNS)[number];

function questionKey(name: string) {
  return `q:${name}`;
}

function answerName(key: string) {
  return key.startsWith("q:") ? key.slice(2) : "";
}

function scoreVariant(percent: number | null | undefined) {
  if (percent === null || percent === undefined) return "secondary" as const;
  if (percent >= 85) return "default" as const;
  if (percent >= 60) return "secondary" as const;
  return "destructive" as const;
}

export default function SubmissionsPage() {
  const { t } = useTranslation();
  const selectedLocale = useLocaleStore((state) => state.locale);
  const kinds = useEstablishmentKinds();
  const calendar = useSystemCalendar();
  const { params, update, page, setPage } = useListParams();
  const [pageSize, setPageSize] = useTablePageSize();
  const search = params.get("search") ?? "";
  const debouncedSearch = useDebouncedValue(search, 300);
  const kind = params.get("establishment_kind") ?? "";
  const establishmentId = params.get("establishment_id") ?? "";
  const checklistId = params.get("checklist_id") ?? "";
  const submitter = params.get("submitter") ?? "";
  const reviewStatus = params.get("review_status") ?? "";
  const ordering = params.get("ordering") ?? "";
  const dateFrom = params.get("date_from") ?? "";
  const dateTo = params.get("date_to") ?? "";
  const datesValid = validDateRange(dateFrom, dateTo);
  const [visible, setVisible] = useState<string[]>([...BASE_COLUMNS]);
  const [answerFilters, setAnswerFilters] = useState<Record<string, string>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [advanced, setAdvanced] = useState(
    Boolean(
      establishmentId ||
      checklistId ||
      submitter ||
      dateFrom ||
      dateTo ||
      Array.from(params.keys()).some((key) => key.startsWith("answer.")),
    ),
  );
  const initializedFor = useRef<string | null>(null);

  const establishments = useQuery({
    queryKey: ["submission-establishment-choices", kind, checklistId],
    enabled: advanced,
    queryFn: async () =>
      (
        await api.get<{ name: string; label: string }[]>("/integrations/establishment-choices/", {
          params: { kind, checklist_id: checklistId || undefined },
        })
      ).data,
  });
  const checklists = useApiQuery<Checklist[]>(["checklists"], "/checklists/");
  const submitters = useApiQuery<{ submitters: { id: string; name: string }[] }>(
    ["submission-users"],
    "/submissions/users/",
  );
  const questions = useApiQuery<ChecklistQuestion[]>(
    ["checklist-questions", checklistId],
    `/checklists/${checklistId}/questions/`,
    {},
    { enabled: Boolean(checklistId) },
  );
  const questionList = useMemo(() => questions.data ?? [], [questions.data]);
  const language = (selectedLocale || "ps").split(/[-_]/)[0].toLowerCase();
  const localizedText = (translations: Record<string, string> | undefined, fallback: string) =>
    translations?.[language] || translations?.ps || fallback;
  const questionLabel = (question: ChecklistQuestion) =>
    localizedText(question.label_translations, question.label || question.name);
  const questionGroup = (question: ChecklistQuestion) =>
    localizedText(question.group_translations, question.group);
  const questionKeys = useMemo(
    () => questionList.map((question) => questionKey(question.name)),
    [questionList],
  );
  const storageKey = `mandi-submissions-columns-${checklistId || "all"}`;
  const answerParams = useMemo(() => {
    const entries: Record<string, string> = {};
    params.forEach((value, key) => {
      if (key.startsWith("answer.") && value) entries[key] = value;
    });
    return entries;
  }, [params]);

  useEffect(() => {
    const current = checklistId || "__all__";
    if (initializedFor.current === current) return;
    if (checklistId && questions.isPending) return;
    initializedFor.current = current;
    const allowed = new Set<string>([...BASE_COLUMNS, ...questionKeys]);
    const stored = localStorage.getItem(storageKey);
    let next: string[] | null = null;
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          next = parsed.filter((key): key is string => typeof key === "string" && allowed.has(key));
          const durationMigrationKey = `${storageKey}-duration-added`;
          if (!localStorage.getItem(durationMigrationKey) && !next.includes("__duration")) {
            const oldIndex = parsed.findIndex((key) => key === "__started" || key === "__finished");
            const position =
              oldIndex < 0
                ? Math.max(0, next.indexOf("__submitter") + 1)
                : parsed
                    .slice(0, oldIndex)
                    .filter((key) => typeof key === "string" && allowed.has(key)).length;
            next.splice(position, 0, "__duration");
          }
          localStorage.setItem(durationMigrationKey, "1");
        }
      } catch {
        next = null;
      }
    }
    const migrationKey = `${storageKey}-submitter-added`;
    if (next && !localStorage.getItem(migrationKey) && !next.includes("__submitter")) {
      const submittedIndex = next.indexOf("__submitted");
      next.splice(submittedIndex < 0 ? 0 : submittedIndex + 1, 0, "__submitter");
    }
    localStorage.setItem(migrationKey, "1");
    const reviewMigrationKey = `${storageKey}-review-added`;
    if (next && !localStorage.getItem(reviewMigrationKey) && !next.includes("__review"))
      next.push("__review");
    localStorage.setItem(reviewMigrationKey, "1");
    setVisible(next && next.length ? next : [...BASE_COLUMNS, ...questionKeys]);
  }, [checklistId, questionKeys, questions.isPending, storageKey]);

  useEffect(() => {
    if (initializedFor.current !== (checklistId || "__all__")) return;
    localStorage.setItem(storageKey, JSON.stringify(visible));
  }, [checklistId, storageKey, visible]);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(answerParams)) {
      next[key.slice("answer.".length)] = value;
    }
    setAnswerFilters(next);
  }, [answerParams]);

  const submissions = useApiQuery<Page<Submission>>(
    ["submissions"],
    "/submissions/",
    {
      search: debouncedSearch,
      establishment_kind: kind,
      establishment_id: establishmentId,
      checklist_id: checklistId,
      submitter,
      review_status: reviewStatus,
      ordering,
      date_from: dateFrom,
      date_to: datesValid ? dateTo : "",
      ...answerParams,
      page,
      page_size: pageSize,
    },
    { enabled: datesValid, keepPreviousData: true },
  );

  const rows = submissions.data?.results ?? [];
  const count = submissions.data?.count ?? 0;
  const activeAnswerFilters = Object.keys(answerParams).length;
  const advancedCount =
    [establishmentId, checklistId, submitter, dateFrom, dateTo].filter(Boolean).length +
    activeAnswerFilters;
  const filtersActive = Boolean(
    search ||
    kind ||
    reviewStatus ||
    establishmentId ||
    checklistId ||
    submitter ||
    dateFrom ||
    dateTo ||
    activeAnswerFilters,
  );

  const columnOptions = [
    { key: "__submitted", label: t("Submitted") },
    { key: "__submitter", label: t("Submitted by") },
    { key: "__duration", label: t("Elapsed time") },
    { key: "__establishment", label: t("Establishment") },
    { key: "__kind", label: t("Type") },
    { key: "__checklist", label: t("Checklist") },
    { key: "__score", label: t("Score") },
    { key: "__review", label: t("Quality review") },
    ...questionList.map((question) => ({
      key: questionKey(question.name),
      label: questionLabel(question),
    })),
  ];
  const defaultColumns = [...BASE_COLUMNS, ...questionKeys];
  const columns = visible.filter((key) => columnOptions.some((option) => option.key === key));

  const applyAnswerFilters = () => {
    const values: Record<string, string> = {};
    for (const question of questionList) {
      values[`answer.${question.name}`] = answerFilters[question.name] ?? "";
    }
    update(values);
  };

  const clearAnswerFilters = () => {
    const values: Record<string, string> = {};
    for (const key of Object.keys(answerParams)) {
      values[key] = "";
    }
    setAnswerFilters({});
    update(values);
  };

  const questionValue = (submission: Submission, name: string) => {
    const answer = submission.answers?.find((item) => item.name === name);
    if (!answer) return "—";
    const question = questionList.find((item) => item.name === name);
    const type = (question?.type || answer.type || "").toLowerCase();
    if (type === "location" || type.endsWith("geopoint")) {
      return (
        <Suspense
          fallback={
            <span
              aria-label={t("Loading map…")}
              className="bg-muted block h-40 w-64 max-w-full rounded border"
            />
          }
        >
          <SubmissionLocationMap
            title={question ? questionLabel(question) : answer.label || answer.name}
            value={answer.value}
            fallback={answer.display}
            accuracyMeters={answer.accuracy}
          />
        </Suspense>
      );
    }
    if (!question) return answer.display || "—";
    if (
      question.choices.length &&
      (typeof answer.value === "string" || Array.isArray(answer.value))
    ) {
      const values = Array.isArray(answer.value)
        ? answer.value
        : answer.value.split(/\s+/).filter(Boolean);
      return values
        .map((value) => {
          const choice = question.choices.find((item) => item.value === String(value));
          return choice ? localizedText(choice.translations, choice.label) : String(value);
        })
        .join(", ");
    }
    return answer.display || "—";
  };

  const baseCell = (key: BaseColumn, submission: Submission) => {
    switch (key) {
      case "__duration": {
        const seconds = submission.entry?.duration_seconds;
        return seconds == null ? (
          "—"
        ) : (
          <span title={t("Includes time outside the form")}>
            {t("{{minutes}} min {{seconds}} sec", {
              minutes: Math.floor(seconds / 60),
              seconds: Math.floor(seconds % 60),
            })}
          </span>
        );
      }
      case "__submitted":
        return <SystemDateTime value={submission.submitted_at} includeTime />;
      case "__submitter":
        return submission.submitted_by || "—";
      case "__establishment":
        return submission.establishment_id ? (
          <Link
            className="entity-link relative z-10"
            to={`/establishments/${submission.establishment_id}`}
          >
            {submission.establishment_name ?? "—"}
          </Link>
        ) : (
          <span className="text-muted-foreground">{t("No establishment")}</span>
        );
      case "__kind":
        return submission.establishment_kind ? t(choiceLabel(submission.establishment_kind)) : "—";
      case "__checklist":
        return submission.checklist_name ?? "—";
      case "__review":
        return <ReviewStatusBadge status={submission.review.status} />;
      case "__score":
        return submission.scores?.percent === null || submission.scores?.percent === undefined ? (
          <span className="text-muted-foreground">{t("No score")}</span>
        ) : (
          <Badge variant={scoreVariant(submission.scores.percent)}>
            {submission.scores.percent}%
          </Badge>
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      <AppTitle
        title={t("Submissions")}
        description={
          checklistId
            ? t(
                "Each question is a column. Choose columns, filter by answers, or narrow to one establishment.",
              )
            : t("All collected forms. Choose a checklist to show one column per question.")
        }
        others={
          establishmentId && checklistId ? (
            <SubmissionComparison
              key={`${establishmentId}:${checklistId}`}
              establishmentId={establishmentId}
              checklistId={Number(checklistId)}
              checklistName={
                checklists.data?.find((item) => String(item.id) === checklistId)?.name ??
                t("Checklist")
              }
              initialSubmissions={rows}
            />
          ) : null
        }
      />

      <PageSection>
        <div className="space-y-4">
          <div className="space-y-4 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-0 flex-1 basis-60">
                <Search className="text-muted-foreground absolute start-3 top-1/2 size-4 -translate-y-1/2" />
                <Input
                  className="ps-9"
                  value={search}
                  onChange={(event) => update({ search: event.target.value }, true, true)}
                  aria-label={t("Search submissions")}
                  placeholder={t("Search by establishment or submission id")}
                />
              </div>
              <Select
                placeholder={t("Establishment type")}
                value={kind || "__all__"}
                onChange={(value) => {
                  update({
                    establishment_kind: value === "__all__" ? "" : String(value),
                    establishment_id: "",
                  });
                }}
                options={[
                  { value: "__all__", label: t("All types") },
                  ...kinds.map((value) => ({ value, label: t(choiceLabel(value)) })),
                ]}
              />
              <Select
                label={t("Quality review")}
                value={reviewStatus || "__all__"}
                onChange={(value) =>
                  update({ review_status: value === "__all__" ? "" : String(value) })
                }
                options={[
                  { value: "__all__", label: t("All review statuses") },
                  ...Object.entries(REVIEW_LABELS).map(([value, label]) => ({
                    value,
                    label: t(label),
                  })),
                ]}
              />
              <Button
                variant="outline"
                aria-expanded={advanced}
                aria-controls="submission-advanced-filters"
                onClick={() => setAdvanced((value) => !value)}
              >
                <SlidersHorizontal />
                {t("Advanced filters")}
                <span
                  className={
                    advancedCount ? "inline-block min-w-5" : "invisible inline-block min-w-5"
                  }
                >
                  ({advancedCount})
                </span>
                <ChevronDown
                  className={
                    advanced
                      ? "size-4 rotate-180 transition-transform"
                      : "size-4 transition-transform"
                  }
                />
              </Button>
              <Button
                variant="ghost"
                disabled={!filtersActive}
                onClick={() => {
                  const next: Record<string, string> = {
                    search: "",
                    review_status: "",
                    establishment_kind: "",
                    establishment_id: "",
                    checklist_id: "",
                    submitter: "",
                    date_from: "",
                    date_to: "",
                  };
                  for (const key of Object.keys(answerParams)) next[key] = "";
                  setAnswerFilters({});
                  update(next);
                }}
              >
                {t("Clear filters")}
              </Button>
            </div>

            {advanced && (
              <div id="submission-advanced-filters" className="space-y-4">
                <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="submission-establishment"
                      className="text-muted-foreground block text-xs font-medium"
                    >
                      {t("Establishment")}
                    </label>
                    <Select
                      id="submission-establishment"
                      label={t("Establishment")}
                      className="w-full"
                      value={establishmentId}
                      busy={establishments.isFetching}
                      onChange={(value) => update({ establishment_id: String(value) })}
                      options={[
                        { value: "", label: t("All establishments") },
                        ...(establishments.data ?? []).map((item) => ({
                          value: item.name,
                          label: item.label,
                        })),
                      ]}
                    />
                    {establishments.error && (
                      <button
                        type="button"
                        className="text-destructive text-xs underline"
                        onClick={() => establishments.refetch()}
                      >
                        {t("Could not load establishments. Retry")}
                      </button>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-muted-foreground block text-xs font-medium">
                      {t("Checklist")}
                    </span>
                    <Select
                      placeholder={t("Checklist")}
                      className="w-full"
                      value={checklistId || "__all__"}
                      onChange={(value) => {
                        const next: Record<string, string> = {
                          checklist_id: value === "__all__" ? "" : String(value),
                          establishment_id: "",
                        };
                        for (const key of Object.keys(answerParams)) next[key] = "";
                        update(next);
                      }}
                      options={[
                        { value: "__all__", label: t("All checklists") },
                        ...(checklists.data ?? []).map((item) => ({
                          value: String(item.id),
                          label: item.name,
                        })),
                      ]}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-muted-foreground block text-xs font-medium">
                      {t("Submitted by")}
                    </span>
                    <Select
                      placeholder={t("Submitted by")}
                      className="w-full"
                      value={submitter || "__all__"}
                      onChange={(value) =>
                        update({ submitter: value === "__all__" ? "" : String(value) })
                      }
                      options={[
                        { value: "__all__", label: t("All submitters") },
                        ...(submitters.data?.submitters ?? []).map((item) => ({
                          value: item.id,
                          label: item.name,
                        })),
                      ]}
                    />
                    {submitters.error && (
                      <button
                        type="button"
                        className="text-destructive text-xs underline"
                        onClick={() => submitters.refetch()}
                      >
                        {t("Could not load submitters. Retry")}
                      </button>
                    )}
                  </div>
                  <SimpleDatePicker
                    label={t("From date")}
                    value={dateFrom}
                    initialCalendar={calendar}
                    saveInCalendar="miladi"
                    onChange={(value) => update({ date_from: value })}
                    containerClassName="w-full"
                  />
                  <SimpleDatePicker
                    label={t("To date")}
                    value={dateTo}
                    initialCalendar={calendar}
                    saveInCalendar="miladi"
                    onChange={(value) => update({ date_to: value })}
                    error={datesValid ? undefined : t("End date must be on or after start date.")}
                    containerClassName="w-full"
                  />
                </div>
                <Button
                  variant="outline"
                  aria-expanded={filtersOpen}
                  aria-controls="submission-column-filters"
                  onClick={() => setFiltersOpen((value) => !value)}
                  disabled={!questionList.length}
                >
                  <SlidersHorizontal /> {t("Column filters")}{" "}
                  {activeAnswerFilters ? ` (${activeAnswerFilters})` : null}
                </Button>
                {filtersOpen && questionList.length ? (
                  <div id="submission-column-filters" className="space-y-3 border-t pt-4">
                    <p className="text-muted-foreground text-sm">
                      {t("Filter submissions by the answers in each column.")}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {questionList.map((question) => (
                        <div key={question.name} className="space-y-1.5">
                          <label
                            className="block text-xs font-medium"
                            htmlFor={`answer-filter-${question.name}`}
                          >
                            {questionLabel(question)}
                            {question.group ? (
                              <span className="text-muted-foreground">
                                {" "}
                                · {questionGroup(question)}
                              </span>
                            ) : null}
                          </label>
                          <Input
                            id={`answer-filter-${question.name}`}
                            value={answerFilters[question.name] ?? ""}
                            onChange={(event) =>
                              setAnswerFilters((previous) => ({
                                ...previous,
                                [question.name]: event.target.value,
                              }))
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter") applyAnswerFilters();
                            }}
                            placeholder={t("Filter by answer")}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={applyAnswerFilters}>
                        <Filter />
                        {t("Apply column filters")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={clearAnswerFilters}>
                        {t("Clear column filters")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <DataTableColumnSettings
              columns={columnOptions}
              visibleColumns={visible}
              onChange={setVisible}
              onReset={() => setVisible(defaultColumns)}
              labels={{
                button: t("Columns"),
                title: t("Choose columns"),
                reset: t("Show all columns"),
                moveUp: t("Move column up"),
                moveDown: t("Move column down"),
              }}
              idPrefix="submission-column"
            />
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
              className={questionList.length ? "min-w-max" : "min-w-[760px]"}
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
                  {columns.map((key) => {
                    const sortField =
                      key === "__duration" ? "duration" : key === "__score" ? "score" : null;
                    const active =
                      sortField && (ordering === sortField || ordering === `-${sortField}`);
                    const descending = active && ordering.startsWith("-");
                    const SortIcon = active ? (descending ? ArrowDown : ArrowUp) : ArrowUpDown;
                    const label = columnOptions.find((option) => option.key === key)?.label ?? key;
                    return (
                      <TableHead
                        key={key}
                        className="whitespace-nowrap"
                        aria-sort={
                          sortField
                            ? active
                              ? descending
                                ? "descending"
                                : "ascending"
                              : "none"
                            : undefined
                        }
                      >
                        {sortField ? (
                          <button
                            type="button"
                            className="focus-visible:ring-ring flex items-center gap-1 rounded-sm py-2 text-start focus-visible:ring-2 focus-visible:outline-none"
                            onClick={() =>
                              update({
                                ordering: active && !descending ? `-${sortField}` : sortField,
                              })
                            }
                            title={
                              sortField === "duration"
                                ? t("Includes time outside the form")
                                : undefined
                            }
                          >
                            {label}
                            <SortIcon
                              className={active ? "size-3" : "size-3 opacity-40"}
                              aria-hidden="true"
                            />
                          </button>
                        ) : (
                          label
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((submission) => (
                  <TableRow
                    key={submission.id}
                    className="hover:bg-muted/50 relative cursor-pointer"
                  >
                    {columns.map((key, index) =>
                      key.startsWith("q:") ? (
                        <TableCell
                          key={key}
                          className="max-w-[240px] align-top break-words whitespace-normal"
                        >
                          {index === 0 ? (
                            <Link
                              aria-label={`${t("Submission")} ${submission.id}`}
                              className="focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                              to={`/submissions/${submission.id}`}
                            />
                          ) : null}
                          {questionValue(submission, answerName(key))}
                        </TableCell>
                      ) : (
                        <TableCell key={key}>
                          {index === 0 ? (
                            <Link
                              aria-label={`${t("Submission")} ${submission.id}`}
                              className="focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                              to={`/submissions/${submission.id}`}
                            />
                          ) : null}
                          {baseCell(key as BaseColumn, submission)}
                        </TableCell>
                      ),
                    )}
                  </TableRow>
                ))}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={Math.max(columns.length, 1)}
                      className="text-muted-foreground py-8 text-center"
                    >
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
    </div>
  );
}
