import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Can } from "@/components/Can";
import { PageSection } from "@/components/PageSection";
import { AppErrorState } from "@/components/public/AppErrorState";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/custom/Select";
import { Textarea } from "@/components/ui/textarea";
import { useApiQuery } from "@/features/shared/api";
import {
  api,
  errorMessage,
  type ReviewStatus,
  type Submission,
  type SubmissionReviewEvent,
} from "@/lib/api";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { REVIEW_LABELS } from "./review-status";

export default function SubmissionQualityReview({ submission }: { submission: Submission }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [notes, setNotes] = useState("");
  const [assignee, setAssignee] = useState(
    submission.correction_assignee ? String(submission.correction_assignee) : "",
  );
  const [due, setDue] = useState(submission.correction_due || "");
  const employees = useApiQuery<import("@/lib/api").Page<import("@/lib/api").Employee>>(
    ["review-employees"],
    "/employees/",
    { page_size: 100 },
  );
  const history = useApiQuery<SubmissionReviewEvent[]>(
    ["submission-reviews", submission.id],
    `/collection-submissions/${submission.id}/reviews/`,
  );
  const review = useMutation({
    mutationFn: async () =>
      (
        await api.post<Submission>(`/collection-submissions/${submission.id}/reviews/`, {
          status,
          notes,
          correction_assignee: status === "needs_correction" && assignee ? Number(assignee) : null,
          correction_due: status === "needs_correction" && due ? due : null,
          expected_revision: submission.review.revision,
        })
      ).data,
    onSuccess: (data) => {
      client.setQueryData(["submission", String(submission.id), {}], data);
      client.invalidateQueries({ queryKey: ["submission", String(submission.id)] });
      client.invalidateQueries({ queryKey: ["submission-reviews", submission.id] });
      client.invalidateQueries({ queryKey: ["submissions"] });
      client.invalidateQueries({ queryKey: ["checklist-submissions"] });
      client.invalidateQueries({ queryKey: ["establishment-submission-groups"] });
      setStatus("");
      setNotes("");
    },
  });
  const notesRequired = status === "needs_correction" || status === "rejected";
  return (
    <PageSection
      title={t("Quality review")}
      description={t(
        "Review the submission data and evidence. Approval applies to this submission, not to the establishment's compliance.",
      )}
    >
      <div className="space-y-5">
        {submission.historical_schema_available === false && (
          <p role="status">
            {t(
              "The historical form definition is unavailable; answers are shown without current form labels.",
            )}
          </p>
        )}
        {submission.quality_warnings?.map((warning) => (
          <p role="status" className="text-destructive" key={warning}>
            {t(warning)}
          </p>
        ))}
        {submission.correction_due && (
          <p>
            {t("Correction due")}: {submission.correction_due}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3" aria-live="polite">
          <ReviewStatusBadge status={submission.review.status} />
          {submission.review.reviewed_at && (
            <span className="text-muted-foreground text-sm">
              {submission.review.reviewer_name} ·{" "}
              <SystemDateTime value={submission.review.reviewed_at} includeTime />
            </span>
          )}
        </div>
        {submission.review.notes && (
          <p className="text-sm whitespace-pre-wrap">{submission.review.notes}</p>
        )}
        <Can permission="integrations.review_collectionsubmission">
          <form
            className="space-y-3 rounded-lg border p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!review.isPending) review.mutate();
            }}
          >
            <fieldset disabled={review.isPending} className="space-y-3">
              <Select
                id="quality-review-decision"
                label={t("Review decision")}
                value={status}
                onChange={(value) => setStatus(String(value) as ReviewStatus)}
                options={[
                  { value: "", label: t("Choose a decision") },
                  ...Object.entries(REVIEW_LABELS)
                    .filter(([value]) => value !== submission.review.status)
                    .map(([value, label]) => ({ value, label: t(label) })),
                ]}
              />
              <label className="block space-y-1 text-sm">
                <span>
                  {t(notesRequired ? "Review notes (required)" : "Review notes (optional)")}
                </span>
                <Textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  required={notesRequired}
                  maxLength={5000}
                />
              </label>
              {status === "needs_correction" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block space-y-1">
                    <span>{t("Correction assignee")}</span>
                    <select
                      className="w-full rounded border p-2"
                      value={assignee}
                      onChange={(e) => setAssignee(e.target.value)}
                    >
                      <option value="">{t("Unassigned")}</option>
                      {employees.data?.results
                        .filter((row) => row.is_active)
                        .map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.display_name || row.email}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span>{t("Correction due")}</span>
                    <input
                      className="w-full rounded border p-2"
                      type="date"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <Button
                type="submit"
                disabled={
                  !status ||
                  status === submission.review.status ||
                  (notesRequired && !notes.trim()) ||
                  review.isPending
                }
              >
                {t(review.isPending ? "Saving…" : "Save review")}
              </Button>
            </fieldset>
            {review.error && (
              <AppErrorState
                message={errorMessage(review.error)}
                onRetry={() => {
                  client.invalidateQueries({ queryKey: ["submission", String(submission.id)] });
                  client.invalidateQueries({ queryKey: ["submission-reviews", submission.id] });
                  review.reset();
                  setStatus("");
                }}
              />
            )}
          </form>
        </Can>
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t("Review history")}</summary>
          <div className="mt-3 space-y-3">
            {history.isPending && <p className="text-muted-foreground text-sm">{t("Loading…")}</p>}
            {history.error && (
              <AppErrorState
                message={errorMessage(history.error)}
                onRetry={() => history.refetch()}
              />
            )}
            {history.data?.length === 0 && (
              <p className="text-muted-foreground text-sm">{t("No review decisions yet.")}</p>
            )}
            {history.data?.map((event) => (
              <div key={event.id} className="space-y-2 border-s-2 ps-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <ReviewStatusBadge status={event.status} />
                  <span>{event.reviewer_name || t("System")}</span>
                  <SystemDateTime value={event.reviewed_at} includeTime />
                </div>
                {event.notes && (
                  <p className="whitespace-pre-wrap">
                    {event.reviewer_name ? event.notes : t(event.notes)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </details>
      </div>
    </PageSection>
  );
}
