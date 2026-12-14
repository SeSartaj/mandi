import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, ArrowUpRight, Download, Search, X } from "lucide-react";
import { Link } from "react-router";
import { AppDialog } from "@/components/public/AppDialog";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SubmissionMedia } from "@/features/checklists/SubmissionMedia";
import { useApiQuery } from "@/features/shared/api";
import { errorMessage, type Page, type Submission } from "@/lib/api";
import SubmissionComparisonCharts from "./SubmissionComparisonCharts";
import { localizeSubmission } from "./translation";
import {
  answerSignature,
  compareAnswers,
  comparisonColor,
  downloadComparisonCsv,
  orderSubmissions,
  overallScoreChange,
  scorePercent,
} from "./submission-comparison";

type ComparisonProps = {
  establishmentId: string;
  checklistId: number;
  checklistName: string;
  initialSubmissions?: Submission[];
  disabled?: boolean;
};

export default function SubmissionComparison(props: ComparisonProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={props.disabled}>
        <ArrowLeftRight className="size-4" />
        {t("Compare submissions")}
      </Button>
      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Compare submissions")}
        description={[props.initialSubmissions?.[0]?.establishment_name, props.checklistName]
          .filter(Boolean)
          .join(" · ")}
        size="3xl"
        contentClassName="max-h-[92dvh] overflow-y-auto"
      >
        {open && (
          <ComparisonWorkspace key={`${props.establishmentId}:${props.checklistId}`} {...props} />
        )}
      </AppDialog>
    </>
  );
}

function ComparisonWorkspace({
  establishmentId,
  checklistId,
  initialSubmissions = [],
}: ComparisonProps) {
  const { t, i18n } = useTranslation();
  const sameForm = (submission: Submission) =>
    submission.establishment_id === establishmentId && submission.checklist_id === checklistId;
  const [selected, setSelected] = useState<Submission[]>(() =>
    initialSubmissions.filter(sameForm).slice(0, 2),
  );
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const available = useApiQuery<Page<Submission>>(
    ["submission-comparison", establishmentId, checklistId],
    "/submissions/",
    { establishment_id: establishmentId, checklist_id: checklistId, page, page_size: 12 },
  );
  const submissions = useMemo(
    () => orderSubmissions(selected).map((item) => localizeSubmission(item, i18n.language)),
    [selected, i18n.language],
  );
  const rows = useMemo(() => compareAnswers(submissions), [submissions]);
  const changedCount = rows.filter((row) => row.changed).length;
  const query = search.trim().toLocaleLowerCase();
  const visibleRows = rows.filter(
    (row) =>
      (!differencesOnly || row.changed) &&
      (!query || `${row.label} ${row.group} ${row.name}`.toLocaleLowerCase().includes(query)),
  );
  const pages = Math.max(1, Math.ceil((available.data?.count ?? 0) / 12));
  const differentVersions =
    new Set(submissions.map((submission) => submission.form_version)).size > 1;
  const change = overallScoreChange(submissions);
  const ready = submissions.length >= 2;

  const toggleSubmission = (submission: Submission) => {
    if (!sameForm(submission)) return;
    setSelected((current) =>
      current.some((item) => item.id === submission.id)
        ? current.filter((item) => item.id !== submission.id)
        : [...current, submission],
    );
  };

  return (
    <div className="submission-comparison space-y-6">
      <section className="space-y-3" aria-label={t("Choose submissions")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{t("Choose submissions")}</h3>
            <p className="text-muted-foreground mt-1 text-sm">
              {t("Select two or more submissions of this form for this establishment.")}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={!selected.length}
            onClick={() => setSelected([])}
          >
            {t("Clear selection")}
          </Button>
        </div>
        {available.isPending ? (
          <AppLoader label={t("Loading…")} className="py-6" />
        ) : available.error ? (
          <AppErrorState
            message={errorMessage(available.error)}
            onRetry={() => available.refetch()}
          />
        ) : (
          <>
            <div className="submission-comparison-picker">
              {(available.data?.results ?? []).filter(sameForm).map((submission) => {
                const checked = selected.some((item) => item.id === submission.id);
                const percent = scorePercent(submission.scores?.percent);
                return (
                  <label
                    key={submission.id}
                    className={`submission-comparison-option ${checked ? "is-selected" : ""}`}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleSubmission(submission)}
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block text-sm font-medium">
                        <SystemDateTime value={submission.submitted_at} includeTime />
                      </span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {t("Form version")}: {submission.form_version || "—"} · #{submission.id}
                      </span>
                    </span>
                    <Badge variant="secondary">
                      {percent === null ? t("No score") : `${percent}%`}
                    </Badge>
                  </label>
                );
              })}
            </div>
            {!available.data?.count && <p className="muted text-sm">{t("No submissions yet.")}</p>}
            {pages > 1 && (
              <div className="flex items-center justify-end gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  {t("Previous")}
                </Button>
                <span className="text-muted-foreground text-xs">
                  {t("Page {{page}} of {{pages}}", { page, pages })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t("Next")}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {!!submissions.length && (
        <div className="submission-comparison-selected" aria-label={t("Selected submissions")}>
          {submissions.map((submission, index) => (
            <div key={submission.id} className="submission-comparison-chip">
              <span
                className="submission-comparison-color"
                style={{ backgroundColor: comparisonColor(index) }}
              />
              <strong>#{index + 1}</strong>
              <Link to={`/submissions/${submission.id}`} className="hover:underline">
                <SystemDateTime value={submission.submitted_at} includeTime />
              </Link>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                onClick={() => toggleSubmission(submission)}
                aria-label={t("Remove submission {{number}}", { number: index + 1 })}
              >
                <X className="size-3" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {!ready ? (
        <div className="submission-comparison-empty">
          <ArrowLeftRight className="size-7" aria-hidden="true" />
          <h3>{t("Select at least two submissions to compare.")}</h3>
          <p>{t("Your selection is kept when you browse other pages of submissions.")}</p>
        </div>
      ) : (
        <>
          <div className="submission-comparison-summary">
            <div>
              <span>{t("Selected submissions")}</span>
              <strong>{submissions.length}</strong>
              <small>{t("Same establishment and form")}</small>
            </div>
            <div>
              <span>{t("Overall score change")}</span>
              <strong
                className={
                  change === null || change === 0
                    ? ""
                    : change > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                }
              >
                {change === null
                  ? "—"
                  : t("{{value}} pp", { value: `${change > 0 ? "+" : ""}${change}` })}
              </strong>
              <small>{t("Earliest to latest · percentage points")}</small>
            </div>
            <div>
              <span>{t("Changed answers")}</span>
              <strong>
                {changedCount}
                <span className="submission-comparison-summary-total"> / {rows.length}</span>
              </strong>
              <small>{t("Across the selected submissions")}</small>
            </div>
          </div>
          {differentVersions && (
            <p className="submission-comparison-version-note" role="note">
              {t("Different form versions are selected. Questions and scoring may differ.")}
            </p>
          )}
          <Tabs defaultValue="charts" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TabsList className="w-auto min-w-56">
                <TabsTrigger value="charts">{t("Charts")}</TabsTrigger>
                <TabsTrigger value="answers">{t("Answers")}</TabsTrigger>
              </TabsList>
              <Button
                variant="outline"
                size="sm"
                onClick={() => downloadComparisonCsv(submissions, rows, (key) => t(key))}
              >
                <Download className="size-4" />
                {t("Export comparison")}
              </Button>
            </div>
            <TabsContent value="charts">
              <SubmissionComparisonCharts submissions={submissions} rows={rows} />
            </TabsContent>
            <TabsContent value="answers" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative min-w-52 flex-1 sm:max-w-sm">
                  <Search className="text-muted-foreground absolute start-3 top-1/2 size-4 -translate-y-1/2" />
                  <Input
                    className="ps-9"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("Search questions")}
                    aria-label={t("Search questions")}
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={differencesOnly}
                    onCheckedChange={(checked) => setDifferencesOnly(checked === true)}
                  />
                  {t("Show changed answers only")}
                </label>
              </div>
              <p className="text-muted-foreground text-xs">
                {t(
                  "Answers are matched by question. Highlighted cells differ from the first column.",
                )}
              </p>
              <div className="submission-comparison-answer-table">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="submission-comparison-question">
                        {t("Question")}
                      </TableHead>
                      {submissions.map((submission, index) => (
                        <TableHead key={submission.id} className="min-w-52 align-top">
                          <div className="space-y-1 py-2">
                            <span className="flex items-center gap-2">
                              <span
                                className="submission-comparison-color"
                                style={{ backgroundColor: comparisonColor(index) }}
                              />
                              #{index + 1}
                              {index === 0 && <Badge variant="outline">{t("Baseline")}</Badge>}
                            </span>
                            <Link
                              to={`/submissions/${submission.id}`}
                              className="text-link text-xs"
                            >
                              <SystemDateTime value={submission.submitted_at} includeTime />
                              <ArrowUpRight className="size-3" />
                            </Link>
                            <span className="text-muted-foreground block text-xs font-normal">
                              {t("Form version")}: {submission.form_version || "—"}
                            </span>
                          </div>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRows.map((row) => (
                      <TableRow key={row.name}>
                        <TableCell className="submission-comparison-question align-top whitespace-normal">
                          {row.group && (
                            <span className="text-muted-foreground mb-1 block text-xs" dir="auto">
                              {row.group}
                            </span>
                          )}
                          <span dir="auto">{row.label}</span>
                          {row.changed && (
                            <Badge variant="secondary" className="mt-2 block w-fit">
                              {t("Changed")}
                            </Badge>
                          )}
                        </TableCell>
                        {row.answers.map((answer, index) => (
                          <TableCell
                            key={submissions[index].id}
                            className={`align-top whitespace-normal ${index > 0 && answerSignature(answer) !== answerSignature(row.answers[0]) ? "submission-comparison-answer-changed" : ""}`}
                          >
                            {!answer ? (
                              <span className="text-muted-foreground text-xs italic">
                                {t("Not recorded")}
                              </span>
                            ) : (
                              <div className="space-y-2 break-words" dir="auto">
                                {answer.display || "—"}
                                {(answer.media ?? []).map((media) => (
                                  <SubmissionMedia
                                    key={media.index}
                                    url={media.url}
                                    kind={media.kind}
                                    filename={media.filename}
                                    mimetype={media.mimetype}
                                    compact
                                  />
                                ))}
                              </div>
                            )}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                    {!visibleRows.length && (
                      <TableRow>
                        <TableCell
                          colSpan={submissions.length + 1}
                          className="text-muted-foreground py-10 text-center"
                        >
                          {!rows.length
                            ? t("No answers were recorded.")
                            : differencesOnly && !changedCount
                              ? t("All recorded answers match.")
                              : t("No questions match these filters.")}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
