import {
  Boxes,
  Building2,
  ClipboardCheck,
  Factory,
  FileSpreadsheet,
  Hospital,
  Pill,
  Ship,
  Stethoscope,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { Can } from "@/components/Can";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import AppTitle from "@/components/public/AppTitle";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useApiQuery } from "@/features/shared/api";
import type { Checklist, DashboardEmployeeActivity, DashboardSummary, Page, Submission } from "@/lib/api";
import { errorMessage } from "@/lib/api";
import { choiceLabel } from "@/features/shared/labels";

const establishmentTypeIcons: Record<string, LucideIcon> = {
  pharmacy: Pill,
  wholesaler: Boxes,
  importer: Ship,
  factory: Factory,
  hospital: Hospital,
  clinic: Stethoscope,
};

function detailTitle(view: string) {
  return {
    inspections: "Inspection activities",
    checklists: "Active checklists",
    employees: "Employee submissions",
  }[view] ?? "Overview";
}

function detailDescription(view: string) {
  return {
    inspections: "Recent inspection submissions",
    checklists: "Active checklists and their submission totals",
    employees: "Employees and their recorded submission totals",
  }[view] ?? "";
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const view = searchParams.get("view") || "establishments";
  const summary = useApiQuery<DashboardSummary>(["dashboard-summary"], "/dashboard/summary/");
  const checklists = useApiQuery<Checklist[]>(["dashboard-checklists"], "/checklists/");
  const inspections = useApiQuery<Page<Submission>>(
    ["dashboard-inspections"],
    "/submissions/",
    { page: 1, page_size: 8 },
    { enabled: view === "inspections" },
  );
  const employees = useApiQuery<DashboardEmployeeActivity[]>(
    ["dashboard-employee-activity"],
    "/dashboard/employee-activity/",
    {},
    { enabled: view === "employees" },
  );

  if (summary.isPending || checklists.isPending)
    return <AppLoader label={t("Loading…")} className="py-16" />;
  const error = summary.error ?? checklists.error;
  if (error)
    return (
      <AppErrorState
        message={errorMessage(error)}
        onRetry={() => {
          summary.refetch();
          checklists.refetch();
        }}
      />
    );

  const stats = [
    {
      label: "Establishments",
      value: summary.data?.establishment_count ?? 0,
      icon: Building2,
      view: "establishments",
    },
    {
      label: "Submissions",
      value: summary.data?.submission_count ?? 0,
      icon: ClipboardCheck,
      view: "inspections",
    },
    {
      label: "Checklists",
      value: checklists.data?.filter((checklist) => checklist.collection.status === "deployed").length ?? 0,
      icon: FileSpreadsheet,
      view: "checklists",
    },
  ];
  if (summary.data?.employee_count !== null && summary.data?.employee_count !== undefined) {
    stats.push({
      label: "Employees",
      value: summary.data.employee_count,
      icon: UsersRound,
      view: "employees",
    });
  }

  const series = summary.data?.submission_series ?? [];
  const chartLeft = 48;
  const chartRight = 704;
  const chartTop = 20;
  const chartBottom = 180;
  const chartMax = Math.max(1, ...series.map((point) => point.count));
  const chartAxisMax = chartMax <= 4 ? chartMax : Math.ceil(chartMax / 4) * 4;
  const chartTicks = Math.min(4, chartAxisMax);
  const chartPoints = series.map((point, index) => ({
    ...point,
    x: chartLeft + (index * (chartRight - chartLeft)) / Math.max(series.length - 1, 1),
    y: chartBottom - (point.count / chartAxisMax) * (chartBottom - chartTop),
  }));
  const linePath = chartPoints.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");
  const areaPath = chartPoints.length
    ? `${linePath} L${chartPoints.at(-1)?.x},${chartBottom} L${chartPoints[0].x},${chartBottom} Z`
    : "";
  const dateTickIndices = [0, 6, 12, 18, 24, 29].filter((index) => index < series.length);

  return (
    <div className="space-y-6">
      <AppTitle
        title={t("Overview")}
        others={
          <Can permission="establishments.view_establishment">
            <Button variant="outline" asChild>
              <Link to="/submissions">
                <ClipboardCheck />
                {t("Submissions")}
              </Link>
            </Button>
          </Can>
        }
      />

      <div className="stats-grid">
        {stats.map((stat) => (
          <Card className="stat-card" key={stat.label}>
            <Link className="stat-card-link" to={`/?view=${stat.view}`} aria-current={view === stat.view ? "page" : undefined}>
              <div>
                <span>{t(stat.label)}</span>
                <stat.icon size={20} />
              </div>
              <strong>{stat.value.toLocaleString()}</strong>
              <small>{t("View details")}</small>
            </Link>
          </Card>
        ))}
      </div>

      {view && ["inspections", "checklists", "employees"].includes(view) && (
        <Card className="dashboard-detail-section">
          <div className="dashboard-type-heading">
            <div>
              <h2>{t(detailTitle(view))}</h2>
              <p>{t(detailDescription(view))}</p>
            </div>
            <Button variant="outline" asChild>
              <Link to="/">{t("Back to overview")}</Link>
            </Button>
          </div>
          {view === "inspections" && (
            inspections.isPending ? <AppLoader label={t("Loading…")} className="py-8" /> :
              inspections.error ? <AppErrorState message={errorMessage(inspections.error)} onRetry={() => inspections.refetch()} /> :
                <div className="dashboard-detail-table">
                  <div className="dashboard-detail-row dashboard-detail-header">
                    <span>{t("Establishment")}</span><span>{t("Checklist")}</span><span>{t("Submitted")}</span>
                  </div>
                  {inspections.data?.results.map((submission) => (
                    <Link className="dashboard-detail-row dashboard-detail-link" key={submission.id} to={`/submissions/${submission.id}`}>
                      <span>{submission.establishment_name || "—"}</span>
                      <span>{submission.checklist_name || "—"}</span>
                      <span>{submission.submitted_at ? new Date(submission.submitted_at).toLocaleString() : "—"}</span>
                    </Link>
                  ))}
                  {inspections.data?.results.length === 0 && <p className="text-muted-foreground py-6">{t("No inspection activities found.")}</p>}
                </div>
          )}
          {view === "checklists" && (
            <div className="dashboard-detail-table">
              <div className="dashboard-detail-row dashboard-detail-header"><span>{t("Checklist")}</span><span>{t("Status")}</span><span>{t("Submissions")}</span></div>
              {(checklists.data ?? []).filter((checklist) => checklist.collection.status === "deployed").map((checklist) => (
                <Link className="dashboard-detail-row dashboard-detail-link" key={checklist.id} to={`/checklists/${checklist.id}`}>
                  <span>{checklist.name}</span><span>{t("Active")}</span><strong>{(checklist.submission_count ?? 0).toLocaleString()}</strong>
                </Link>
              ))}
              {(checklists.data ?? []).filter((checklist) => checklist.collection.status === "deployed").length === 0 && <p className="text-muted-foreground py-6">{t("No active checklists found.")}</p>}
            </div>
          )}
          {view === "employees" && (
            employees.isPending ? <AppLoader label={t("Loading…")} className="py-8" /> :
              employees.error ? <AppErrorState message={errorMessage(employees.error)} onRetry={() => employees.refetch()} /> :
                <div className="dashboard-detail-table">
                  <div className="dashboard-detail-row dashboard-detail-header"><span>{t("Employee")}</span><span>{t("Position")}</span><span>{t("Submissions")}</span></div>
                  {employees.data?.map((employee) => (
                    <Link className="dashboard-detail-row dashboard-detail-link" key={employee.id} to={`/employees/${employee.id}`}>
                      <span>{employee.name}<small>@{employee.username}</small></span><span>{employee.position || "—"}</span><strong>{employee.submission_count.toLocaleString()}</strong>
                    </Link>
                  ))}
                  {employees.data?.length === 0 && <p className="text-muted-foreground py-6">{t("No employees found.")}</p>}
                </div>
          )}
        </Card>
      )}

      {view === "inspections" && (
        <Card className="dashboard-submission-section">
        <div className="dashboard-type-heading">
          <div>
            <h2>{t("Submission activity")}</h2>
            <p>{t("Daily submission totals over the last 30 days")}</p>
          </div>
          <span className="dashboard-period">{t("Last 30 days")}</span>
        </div>
        <div className="dashboard-submission-metrics">
          {[
            { label: "Today", value: summary.data?.submissions_today ?? 0 },
            { label: "This week", value: summary.data?.submissions_this_week ?? 0 },
            { label: "This month", value: summary.data?.submissions_this_month ?? 0 },
          ].map((item) => (
            <div className="dashboard-submission-metric" key={item.label}>
              <span>{t(item.label)}</span>
              <strong>{item.value.toLocaleString()}</strong>
            </div>
          ))}
        </div>
        <div className="dashboard-submission-chart-wrap">
          <svg
            className="dashboard-submission-chart"
            viewBox="0 0 720 224"
            width="100%"
            height="224"
            role="img"
            aria-label={t("Daily submissions for the past 30 days")}
          >
            <defs>
              <linearGradient id="dashboard-submission-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.24" />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            {Array.from({ length: chartTicks + 1 }, (_, tick) => tick).map((tick) => {
              const y = chartTop + (tick * (chartBottom - chartTop)) / chartTicks;
              const value = Math.round(chartAxisMax * (1 - tick / chartTicks));
              return (
                <g key={tick}>
                  <line className="dashboard-chart-gridline" x1={chartLeft} x2={chartRight} y1={y} y2={y} />
                  <text className="dashboard-chart-axis-label" x="38" y={y + 4} textAnchor="end">
                    {value.toLocaleString()}
                  </text>
                </g>
              );
            })}
            {areaPath && <path className="dashboard-chart-area" d={areaPath} />}
            {linePath && <path className="dashboard-chart-line" d={linePath} />}
            {chartPoints.filter((point) => point.count > 0).map((point) => (
              <circle
                className="dashboard-chart-point"
                key={point.date}
                cx={point.x}
                cy={point.y}
                r="4"
              >
                <title>
                  {point.date}: {point.count.toLocaleString()}
                </title>
              </circle>
            ))}
            {dateTickIndices.map((index) => {
              const point = chartPoints[index];
              const date = new Date(`${point.date}T12:00:00`);
              return (
                <text
                  className="dashboard-chart-axis-label"
                  key={point.date}
                  x={point.x}
                  y="210"
                  textAnchor={index === 0 ? "start" : index === series.length - 1 ? "end" : "middle"}
                >
                  {date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </text>
              );
            })}
          </svg>
        </div>
        </Card>
      )}

      {view === "establishments" && (
        <Card className="dashboard-type-section">
        <div className="dashboard-type-heading">
          <div>
            <h2>{t("Establishments by type")}</h2>
            <p>{t("Inspected at least once in the past 3 months")}</p>
          </div>
          <span className="dashboard-period">{t("Past 3 months")}</span>
        </div>
        <div className="dashboard-type-grid">
          {summary.data?.establishment_types.map((type, index) => {
            const percent = type.total ? Math.round((type.inspected / type.total) * 100) : 0;
            const radius = 35;
            const circumference = 2 * Math.PI * radius;
            const offset = circumference * (1 - percent / 100);
            const translatedName = t(choiceLabel(type.code));
            const typeName = translatedName === type.code ? type.name : translatedName;
            const TypeIcon = establishmentTypeIcons[type.code] ?? Building2;
            const typeColor = `var(--dashboard-chart-${(index % 5) + 1})`;

            return (
              <article className="dashboard-type-card" key={type.code}>
                <svg
                  className="dashboard-type-ring"
                  viewBox="0 0 88 88"
                  role="img"
                  aria-label={t("{{inspected}} of {{total}} inspected", {
                    inspected: type.inspected.toLocaleString(),
                    total: type.total.toLocaleString(),
                  })}
                  style={{ color: typeColor }}
                >
                  <circle className="dashboard-type-track" cx="44" cy="44" r={radius} />
                  <circle
                    className="dashboard-type-progress"
                    cx="44"
                    cy="44"
                    r={radius}
                    strokeDasharray={circumference}
                    strokeDashoffset={offset}
                  />
                </svg>
                <div className="dashboard-type-percent" aria-hidden="true">
                  {percent}%
                </div>
                <div className="dashboard-type-copy">
                  <div className="dashboard-type-title">
                    <TypeIcon className="dashboard-type-icon" aria-hidden="true" style={{ color: typeColor }} />
                    <h3>{typeName}</h3>
                  </div>
                  <div className="dashboard-type-total">
                    <strong>{type.total.toLocaleString()}</strong>
                    <span>{t("Establishments")}</span>
                  </div>
                  <p>
                    <strong>{type.inspected.toLocaleString()}</strong>{" "}
                    {t("inspected at least once")}
                  </p>
                </div>
              </article>
            );
          })}
          {summary.data?.establishment_types.length === 0 && (
            <p className="text-muted-foreground py-8 text-center">{t("No establishment types found.")}</p>
          )}
        </div>
        </Card>
      )}
    </div>
  );
}
