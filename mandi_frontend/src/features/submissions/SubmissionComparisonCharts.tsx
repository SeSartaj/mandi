import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TrendingDown, TrendingUp } from "lucide-react";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import type { Submission } from "@/lib/api";
import { comparisonColor, scorePercent, type ComparisonRow } from "./submission-comparison";

export default function SubmissionComparisonCharts({
  submissions,
  rows,
}: {
  submissions: Submission[];
  rows: ComparisonRow[];
}) {
  const { t, i18n } = useTranslation();
  const gradient = useId();
  const [activeId, setActiveId] = useState<number | null>(null);
  const active = submissions.find((submission) => submission.id === activeId);
  const width = Math.max(640, submissions.length * 90);
  const left = 46,
    right = width - 28,
    top = 24,
    bottom = 200;
  const points = submissions.map((submission, index) => {
    const percent = scorePercent(submission.scores?.percent);
    return {
      submission,
      percent,
      x: left + (index * (right - left)) / Math.max(submissions.length - 1, 1),
      y: percent === null ? null : bottom - (percent / 100) * (bottom - top),
    };
  });
  // Break the line at a missing score rather than plotting it as zero.
  const segments: string[] = [];
  let path = "";
  for (const point of points) {
    if (point.y === null) {
      if (path) segments.push(path);
      path = "";
    } else path += `${path ? " L" : "M"}${point.x},${point.y}`;
  }
  if (path) segments.push(path);
  const sections = new Map(
    submissions.flatMap((submission) =>
      (submission.scores?.sections ?? []).map((section) => [section.key, section.label] as const),
    ),
  );
  const hasScores = points.some((point) => point.y !== null);
  const changed = rows.filter((row) => row.changed).length;
  const circumference = 2 * Math.PI * 54;
  const sectionChange = (key: string) => {
    if (submissions.length < 2) return null;
    const first = scorePercent(
      submissions[0].scores?.sections?.find((item) => item.key === key)?.percent,
    );
    const last = scorePercent(
      submissions.at(-1)?.scores?.sections?.find((item) => item.key === key)?.percent,
    );
    if (first === null || last === null || first === last) return null;
    if (first === 0) return { isUp: true, value: t("New score"), label: t("New score") };

    const change = Math.round(((last - first) / first) * 1000) / 10;
    if (change === 0) return null;
    const formatted = Math.abs(change).toLocaleString(i18n.language, { maximumFractionDigits: 1 });
    return {
      isUp: change > 0,
      value: `${formatted}%`,
      label: t(change > 0 ? "Increase of {{value}}%" : "Decrease of {{value}}%", {
        value: formatted,
      }),
    };
  };

  return (
    <div className="space-y-5">
      <section className="submission-comparison-chart-card">
        <div className="submission-comparison-chart-heading">
          <div>
            <h3>{t("Score trend")}</h3>
            <p>{t("Selected submissions, from earliest to latest. Missing dates appear last.")}</p>
          </div>
          <span className="submission-comparison-chart-unit">{t("Overall score (%)")}</span>
        </div>
        {hasScores ? (
          <>
            <div className="submission-comparison-chart-scroll" dir="ltr">
              <svg
                viewBox={`0 0 ${width} 248`}
                style={{ minWidth: width > 900 ? width : undefined }}
                role="group"
                aria-label={t("Score trend")}
              >
                <title>{t("Score trend")}</title>
                <defs>
                  <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity=".14" />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <rect
                  x={left}
                  y={top}
                  width={right - left}
                  height={bottom - top}
                  rx="8"
                  fill={`url(#${gradient})`}
                />
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = bottom - (tick / 100) * (bottom - top);
                  return (
                    <g key={tick}>
                      <line
                        x1={left}
                        x2={right}
                        y1={y}
                        y2={y}
                        className="submission-comparison-gridline"
                      />
                      <text
                        x={left - 12}
                        y={y + 4}
                        textAnchor="end"
                        className="submission-comparison-axis"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}
                {segments.map((segment, index) => (
                  <path key={index} d={segment} className="submission-comparison-trend" />
                ))}
                {points.map((point, index) => (
                  <g key={point.submission.id}>
                    <text
                      x={point.x}
                      y={230}
                      textAnchor="middle"
                      className="submission-comparison-axis"
                    >
                      #{index + 1}
                    </text>
                    {point.y !== null && (
                      <>
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r="10"
                          fill={comparisonColor(index)}
                          opacity=".14"
                        />
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r={point.submission.id === activeId ? 6 : 5}
                          fill={comparisonColor(index)}
                          className="submission-comparison-point"
                          tabIndex={0}
                          role="button"
                          aria-label={`${t("Submission")} #${index + 1}: ${point.percent}%`}
                          onClick={() => setActiveId(point.submission.id)}
                          onFocus={() => setActiveId(point.submission.id)}
                          onMouseEnter={() => setActiveId(point.submission.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              setActiveId(point.submission.id);
                            }
                          }}
                        >
                          <title>{point.percent}%</title>
                        </circle>
                      </>
                    )}
                  </g>
                ))}
              </svg>
            </div>
            <div className="submission-comparison-chart-caption" aria-live="polite">
              {active ? (
                <>
                  <SystemDateTime value={active.submitted_at} includeTime /> ·{" "}
                  <strong>{active.scores?.percent}%</strong>
                </>
              ) : (
                t("Choose a point to see its submission.")
              )}
            </div>
          </>
        ) : (
          <p className="submission-comparison-no-data">
            {t("These submissions do not calculate an overall score.")}
          </p>
        )}
      </section>

      {!!rows.length && (
        <section className="submission-comparison-chart-card">
          <div className="submission-comparison-chart-heading">
            <div>
              <h3>{t("Answer changes")}</h3>
              <p>
                {t(
                  "See how many answers vary across your selection, including fields missing from a submission.",
                )}
              </p>
            </div>
          </div>
          <div className="submission-comparison-answer-diagram">
            <svg
              viewBox="0 0 144 144"
              role="img"
              aria-label={t("{{changed}} of {{total}} answers changed", {
                changed,
                total: rows.length,
              })}
            >
              <circle cx="72" cy="72" r="54" fill="none" stroke="var(--muted)" strokeWidth="13" />
              <circle
                cx="72"
                cy="72"
                r="54"
                fill="none"
                stroke="#d97706"
                strokeWidth="13"
                strokeDasharray={`${(circumference * changed) / rows.length} ${circumference}`}
                transform="rotate(-90 72 72)"
              />
              <text
                x="72"
                y="74"
                textAnchor="middle"
                fill="var(--foreground)"
                fontSize="27"
                fontWeight="600"
              >
                {changed}
              </text>
              <text x="72" y="94" textAnchor="middle" className="submission-comparison-axis">
                / {rows.length}
              </text>
            </svg>
            <dl className="space-y-4">
              <div className="flex items-center gap-3">
                <span
                  className="submission-comparison-color"
                  style={{ backgroundColor: "#d97706" }}
                />
                <dt>{t("Changed answers")}</dt>
                <dd className="font-semibold">{changed}</dd>
              </div>
              <div className="flex items-center gap-3">
                <span className="submission-comparison-color bg-muted border" />
                <dt>{t("Matching answers")}</dt>
                <dd className="font-semibold">{rows.length - changed}</dd>
              </div>
            </dl>
          </div>
        </section>
      )}

      <section className="submission-comparison-chart-card">
        <div className="submission-comparison-chart-heading">
          <div>
            <h3>{t("Section comparison")}</h3>
            <p>{t("Section score change from earliest to latest submission.")}</p>
          </div>
        </div>
        {sections.size ? (
          <div className="submission-comparison-sections">
            {[...sections].map(([key, label]) => {
              const change = sectionChange(key);
              const TrendIcon = change?.isUp ? TrendingUp : TrendingDown;
              return (
                <div key={key} className="submission-comparison-section">
                  <div className="submission-comparison-section-heading">
                    <h4 dir="auto">{label}</h4>
                    {change && (
                      <span
                        className={`submission-comparison-change-badge ${change.isUp ? "is-up" : "is-down"}`}
                        aria-label={change.label}
                        title={change.label}
                      >
                        <TrendIcon className="size-3.5" aria-hidden="true" />
                        {change.value}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {submissions.map((submission, index) => {
                      const section = submission.scores?.sections?.find((item) => item.key === key);
                      const percent = scorePercent(section?.percent);
                      return (
                        <div key={submission.id} className="submission-comparison-section-row">
                          <span
                            className="submission-comparison-series-number"
                            style={{ color: comparisonColor(index) }}
                          >
                            #{index + 1}
                          </span>
                          <div className="submission-comparison-bar-track" aria-hidden="true">
                            {percent !== null && (
                              <div
                                style={{
                                  width: `${percent}%`,
                                  backgroundColor: comparisonColor(index),
                                }}
                              />
                            )}
                          </div>
                          <span className="submission-comparison-section-value">
                            {percent === null ? <span className="muted">—</span> : `${percent}%`}
                            <small>
                              {section
                                ? `${section.score}${section.max != null ? ` / ${section.max}` : ""}`
                                : t("Not recorded")}
                            </small>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="submission-comparison-no-data">
            {t("This form does not calculate section scores.")}
          </p>
        )}
      </section>
    </div>
  );
}
