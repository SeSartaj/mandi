import { Clock3, LogIn, LogOut, MapPin, Play, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PageSection } from "@/components/PageSection";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Button } from "@/components/ui/button";
import { useApiQuery } from "@/features/shared/api";
import type { Submission, SubmissionActivityData } from "@/lib/api";

export default function SubmissionActivity({ submission }: { submission: Submission }) {
  const { t } = useTranslation();
  const activity = useApiQuery<SubmissionActivityData>(
    ["submission-activity", submission.id],
    `/collection-submissions/${submission.id}/activity/`,
  );
  const entry = activity.data?.entry ?? submission.entry;
  const audit = activity.data?.audit;
  const duration = (value: number | null | undefined) =>
    value == null
      ? "—"
      : t("{{minutes}} min {{seconds}} sec", {
          minutes: Math.floor(value / 60),
          seconds: Math.floor(value % 60),
        });
  const labels: Record<string, string> = {
    "form start": t("Form started"),
    "form resume": t("Returned to form"),
    "form exit": t("Left form"),
    "form finalize": t("Form finalized"),
  };
  const counts = [
    { label: t("Form starts"), value: audit?.starts, Icon: Play },
    { label: t("Times left"), value: audit?.exits, Icon: LogOut },
    { label: t("Returns to form"), value: audit?.resumes, Icon: LogIn },
  ];

  return (
    <PageSection
      title={t("Form activity")}
      description={t("Entry times recorded by the collection device.")}
    >
      <div className="space-y-5">
        <dl className="submission-entry-times">
          <div>
            <dt>{t("Started")}</dt>
            <dd>
              <SystemDateTime value={entry?.started_at} includeTime />
            </dd>
          </div>
          <div>
            <dt>{t("Finished")}</dt>
            <dd>
              <SystemDateTime value={entry?.finished_at} includeTime />
            </dd>
          </div>
          <div>
            <dt>{t("Elapsed time")}</dt>
            <dd>{duration(entry?.duration_seconds)}</dd>
            <small>{t("Includes time outside the form")}</small>
          </div>
        </dl>
        {entry?.location && (
          <a
            className="text-link text-sm"
            target="_blank"
            rel="noreferrer"
            href={`https://www.openstreetmap.org/?mlat=${entry.location.latitude}&mlon=${entry.location.longitude}#map=17/${entry.location.latitude}/${entry.location.longitude}`}
          >
            <MapPin className="size-4" />
            {t("Captured start location")}
            {entry.location.accuracy != null && (
              <span className="text-muted-foreground">
                {t("Accuracy: {{meters}} m", { meters: Math.round(entry.location.accuracy) })}
              </span>
            )}
          </a>
        )}
        {activity.isPending ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
            <Clock3 className="size-4" />
            {t("Loading activity log…")}
          </p>
        ) : activity.error || audit?.status === "unavailable" || audit?.status === "invalid" ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"
            role="status"
          >
            <span>{t("The activity log could not be read. Exit counts are unavailable.")}</span>
            <Button variant="outline" size="sm" onClick={() => activity.refetch()}>
              <RefreshCw className="size-4" />
              {t("Retry")}
            </Button>
          </div>
        ) : audit?.status === "not_recorded" ? (
          <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
            {t("This submission has no activity log. Exit counts are unavailable.")}
          </p>
        ) : (
          audit?.status === "available" && (
            <>
              <dl className="submission-activity-counts">
                {counts.map(({ label, value, Icon }) => (
                  <div key={label}>
                    <Icon className="size-4" aria-hidden="true" />
                    <dt>{label}</dt>
                    <dd>{value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-muted-foreground text-xs">
                {t(
                  "The normal exit when finalizing a form is excluded. Counts describe recorded form events, not every app switch.",
                )}
              </p>
              {!!audit.interruptions.length && (
                <div className="space-y-3">
                  <h3 className="text-sm font-medium">
                    {t("Time outside the form")}: {duration(audit.outside_seconds)}
                  </h3>
                  <div className="divide-border divide-y rounded-lg border px-4">
                    {audit.interruptions.map((interval, index) => (
                      <div
                        key={`${interval.left_at}:${index}`}
                        className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <LogOut className="text-muted-foreground size-4" />
                          <SystemDateTime value={interval.left_at} includeTime />
                          <span className="text-muted-foreground">→</span>
                          <LogIn className="text-muted-foreground size-4" />
                          <SystemDateTime value={interval.returned_at} includeTime />
                        </div>
                        <span className="font-medium">{duration(interval.seconds)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <details className="space-y-3">
                <summary className="cursor-pointer text-sm font-medium">
                  {t("Activity timeline")}
                </summary>
                <ol className="submission-activity-timeline">
                  {audit.events.map((event, index) => (
                    <li key={`${event.at}:${index}`}>
                      <span className="submission-activity-timeline-dot" />
                      <span>
                        {event.terminal
                          ? t("Normal finalization exit")
                          : (labels[event.type] ?? event.type)}
                      </span>
                      <span className="text-muted-foreground">
                        <SystemDateTime value={event.at} includeTime />
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            </>
          )
        )}
      </div>
    </PageSection>
  );
}
