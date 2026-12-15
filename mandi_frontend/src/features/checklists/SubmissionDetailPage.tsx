import { ExternalLink, FileStack } from "lucide-react";
import { lazy, Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { PageSection } from "@/components/PageSection";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import AppTable from "@/components/public/AppTable";
import PageHeader from "@/components/public/PageHeader";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SubmissionMedia } from "@/features/checklists/SubmissionMedia";
import SubmissionComparison from "@/features/submissions/SubmissionComparison";
import SubmissionCorrectionEditor from "@/features/submissions/SubmissionCorrectionEditor";
import CorrectedAnswer, { useCorrectionIndex } from "@/features/submissions/CorrectedAnswer";
import SubmissionQualityReview from "@/features/submissions/SubmissionQualityReview";
import { ReviewStatusBadge } from "@/features/submissions/ReviewStatusBadge";
import SubmissionActivity from "@/features/submissions/SubmissionActivity";
import { localizedFormText, localizeSubmission } from "@/features/submissions/translation";
const SubmissionLocationMap = lazy(() => import("@/features/submissions/SubmissionLocationMap"));
import { useApiQuery } from "@/features/shared/api";
import type { Submission } from "@/lib/api";
import { errorMessage } from "@/lib/api";

function scoreVariant(percent: number | null | undefined) {
  if (percent === null || percent === undefined) return "secondary" as const;
  if (percent >= 85) return "default" as const;
  if (percent >= 60) return "secondary" as const;
  return "destructive" as const;
}

type SubmissionAnswer = Submission["answers"][number];
type AnswerGroup = { label: string; answers: SubmissionAnswer[] };

function groupAnswers(answers: SubmissionAnswer[]): AnswerGroup[] {
  const groups: AnswerGroup[] = [];
  for (const answer of answers) {
    const label = answer.group || "";
    const current = groups[groups.length - 1];
    if (!current || current.label !== label) {
      groups.push({ label, answers: [answer] });
    } else {
      current.answers.push(answer);
    }
  }
  return groups;
}

export default function SubmissionDetailPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const submission = useApiQuery<Submission>(["submission", id], `/collection-submissions/${id}/`);

  const localized = useMemo(
    () => (submission.data ? localizeSubmission(submission.data, i18n.language) : undefined),
    [submission.data, i18n.language],
  );
  const answers = useMemo(() => localized?.answers ?? [], [localized?.answers]);
  const groups = useMemo(() => groupAnswers(answers), [answers]);
  const corrections = useCorrectionIndex(submission.data?.corrections ?? []);
  const shownCorrections = useMemo(() => new Set(answers.map((answer) => answer.name)), [answers]);
  const orphanCorrections = useMemo(
    () => Array.from(corrections.entries()).filter(([name]) => !shownCorrections.has(name)),
    [corrections, shownCorrections],
  );
  const attachments = submission.data?.attachments ?? [];
  const findings = submission.data?.findings;
  const linkedIndexes = useMemo(
    () =>
      new Set(
        [...answers, ...(findings ?? [])].flatMap((entry) =>
          (entry.media ?? []).map((media) => media.index),
        ),
      ),
    [answers, findings],
  );
  const unlinked = attachments.filter((attachment) => !linkedIndexes.has(attachment.index));

  if (submission.isPending) return <AppLoader label={t("Loading…")} className="py-16" />;
  if (submission.error)
    return (
      <AppErrorState
        message={errorMessage(submission.error)}
        onRetry={() => submission.refetch()}
      />
    );

  const data = localized!;
  const percent = data.scores?.percent;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<FileStack aria-hidden="true" />}
        title={data.establishment_name ?? t("Submission")}
        badge={<ReviewStatusBadge status={data.review.status} />}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <SystemDateTime value={data.submitted_at} includeTime />
            <span>·</span>
            {data.establishment_id ? (
              <Link className="text-link" to={`/establishments/${data.establishment_id}`}>
                {t("Establishment")}
              </Link>
            ) : (
              <span>{t("No establishment")}</span>
            )}
            {percent !== null && percent !== undefined ? (
              <Badge variant={scoreVariant(percent)}>
                {percent}%{data.scores?.max ? ` · ${data.scores.score}/${data.scores.max}` : ""}
              </Badge>
            ) : (
              <Badge variant="secondary">{t("No score")}</Badge>
            )}
          </span>
        }
        actions={
          <>
            <SubmissionCorrectionEditor submission={data} />
            {data.establishment_id && data.checklist_id ? (
              <SubmissionComparison
                establishmentId={data.establishment_id}
                checklistId={data.checklist_id}
                checklistName={data.checklist_name ?? t("Checklist")}
                initialSubmissions={submission.data ? [submission.data] : []}
              />
            ) : null}
          </>
        }
        menu={
          data.form_url ? (
            <DropdownMenuItem asChild>
              <a href={data.form_url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" />
                {t("Open collection service")}
              </a>
            </DropdownMenuItem>
          ) : undefined
        }
      />

      <SubmissionQualityReview key={data.id} submission={data} />
      <SubmissionActivity submission={data} />

      {(data.scores?.sections ?? []).length > 0 ? (
        <PageSection title={t("Section scores")}>
          <AppTable className="min-w-[480px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("Section")}</TableHead>
                <TableHead>{t("Score")}</TableHead>
                <TableHead>{t("Percentage")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data.scores?.sections ?? []).map((section) => (
                <TableRow key={section.key}>
                  <TableCell className="whitespace-normal">{section.label}</TableCell>
                  <TableCell>
                    {section.score}
                    {section.max ? ` / ${section.max}` : ""}
                  </TableCell>
                  <TableCell>{section.percent === null ? "—" : `${section.percent}%`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </AppTable>
        </PageSection>
      ) : null}

      {findings?.length ? (
        <PageSection title={t("Findings")}>
          <ol className="divide-border divide-y">
            {findings.map((finding, index) => (
              <li key={index} className="space-y-2 py-3">
                <h3 className="text-sm font-medium">
                  {index + 1}.{" "}
                  {localizedFormText(finding.label_translations, finding.label, i18n.language)}
                </h3>
                <p className="text-sm whitespace-pre-wrap break-words">{finding.note}</p>
                {finding.media.length ? (
                  <div className="space-y-2">
                    {finding.media.map((media) => (
                      <SubmissionMedia
                        key={media.index}
                        url={media.url}
                        kind={media.kind}
                        filename={media.filename}
                        mimetype={media.mimetype}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="muted text-sm">
                    {t(finding.has_evidence ? "Evidence photo unavailable" : "No photo evidence")}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </PageSection>
      ) : data.findings_reported != null ? (
        <PageSection title={t("Findings")}>
          <p className="muted text-sm">
            {t(data.findings_reported ? "Findings unavailable" : "No findings reported")}
          </p>
        </PageSection>
      ) : null}

      <PageSection title={t("Answers")} description={t("Every field recorded in this submission.")}>
        {answers.length === 0 ? (
          <p className="muted">{t("No answers were recorded.")}</p>
        ) : (
          <div className="space-y-8">
            {groups.map((group, index) => (
              <section key={`${group.label}-${index}`} className="space-y-2">
                {group.label ? <h3 className="text-base font-medium">{group.label}</h3> : null}
                <dl className="divide-border divide-y">
                  {group.answers.map((answer) => {
                    const answerType = answer.type.toLowerCase();
                    const isLocation = answerType === "location" || answerType.endsWith("geopoint");
                    const correction = corrections.get(answer.name);
                    return (
                      <div
                        key={answer.name}
                        className={
                          isLocation
                            ? "grid gap-2 py-3 sm:gap-3"
                            : "grid gap-2 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6"
                        }
                      >
                        <dt className="flex flex-wrap items-center gap-2 text-sm">
                          {answer.label}
                          {correction?.changed ? (
                            <Badge variant="secondary">{t("Changed")}</Badge>
                          ) : null}
                        </dt>
                        <dd className="space-y-2 text-sm break-words">
                          {(answer.media ?? []).length > 0 ? (
                            answer.media.map((media) => (
                              <SubmissionMedia
                                key={media.index}
                                url={media.url}
                                kind={media.kind}
                                filename={media.filename}
                                mimetype={media.mimetype}
                              />
                            ))
                          ) : isLocation ? (
                            <div className="space-y-3">
                              <Suspense
                                fallback={
                                  <span
                                    aria-label={t("Loading map…")}
                                    className="bg-muted block h-80 w-full rounded border"
                                  />
                                }
                              >
                                <SubmissionLocationMap
                                  title={answer.label}
                                  value={answer.value}
                                  fallback=""
                                  accuracyMeters={answer.accuracy}
                                />
                              </Suspense>
                            </div>
                          ) : (
                            answer.display
                          )}
                          {correction ? <CorrectedAnswer answer={correction} /> : null}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </section>
            ))}
            {orphanCorrections.length > 0 ? (
              <section className="space-y-2">
                <h3 className="text-base font-medium">{t("Changed answers")}</h3>
                <dl className="divide-border divide-y">
                  {orphanCorrections.map(([name, correction]) => (
                    <div
                      key={name}
                      className="grid gap-2 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6"
                    >
                      <dt className="text-sm">{name}</dt>
                      <dd className="space-y-2 text-sm">
                        <CorrectedAnswer answer={correction} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}
          </div>
        )}
      </PageSection>

      {unlinked.length > 0 ? (
        <PageSection title={t("Files")} description={t("Uploads not attached to a question.")}>
          <div className="grid gap-3 sm:grid-cols-2">
            {unlinked.map((attachment) => (
              <div key={attachment.index} className="space-y-1">
                <p className="text-sm">{attachment.basename}</p>
                <SubmissionMedia
                  url={attachment.url}
                  kind={attachment.kind}
                  filename={attachment.basename}
                  mimetype={attachment.mimetype}
                />
              </div>
            ))}
          </div>
        </PageSection>
      ) : null}

      <PageSection title={t("Raw submission data")}>
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t("Show raw JSON")}</summary>
          <pre
            className="bg-muted mt-2 max-h-[40vh] overflow-auto rounded-md p-4 text-xs"
            dir="ltr"
          >
            {JSON.stringify(data.data, null, 2)}
          </pre>
        </details>
      </PageSection>
    </div>
  );
}
