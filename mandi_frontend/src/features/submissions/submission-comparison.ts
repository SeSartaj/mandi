import type { Submission, SubmissionAnswer } from "@/lib/api";

export const COMPARISON_COLORS = ["#0d9488", "#7c3aed", "#d97706", "#2563eb", "#db2777", "#65a30d"];

export function comparisonColor(index: number) {
  return COMPARISON_COLORS[index % COMPARISON_COLORS.length];
}

export function orderSubmissions(submissions: Submission[]) {
  const timestamp = (value: string | null) => {
    const date = value ? Date.parse(value) : NaN;
    return Number.isFinite(date) ? date : Infinity;
  };
  return [...submissions].sort(
    (a, b) => timestamp(a.submitted_at) - timestamp(b.submitted_at) || a.id - b.id,
  );
}

export function scorePercent(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

/** Compare recorded values, keeping an absent field distinct from an empty answer. */
export function answerSignature(answer: SubmissionAnswer | undefined): string {
  if (!answer) return "missing";
  let value = answer.value;
  if (answer.type.startsWith("select_multiple")) {
    // The order in which multiple choices were selected has no meaning.
    value = (
      Array.isArray(value)
        ? value
        : typeof value === "string"
          ? value.split(/\s+/).filter(Boolean)
          : [value]
    )
      .map(stableValue)
      .sort((a, b) => (JSON.stringify(a) ?? "").localeCompare(JSON.stringify(b) ?? ""));
  }
  return `recorded:${JSON.stringify(stableValue(value))}`;
}

export type ComparisonRow = {
  name: string;
  label: string;
  group: string;
  answers: (SubmissionAnswer | undefined)[];
  changed: boolean;
};

export function compareAnswers(submissions: Submission[]): ComparisonRow[] {
  const questions = new Map<string, SubmissionAnswer>();
  const answers = submissions.map(
    (submission) =>
      new Map(
        (submission.answers ?? []).map((answer) => {
          questions.set(answer.name, answer);
          return [answer.name, answer] as const;
        }),
      ),
  );
  return [...questions].map(([name, question]) => {
    const values = answers.map((items) => items.get(name));
    return {
      name,
      label: question.label || name,
      group: question.group,
      answers: values,
      changed: new Set(values.map(answerSignature)).size > 1,
    };
  });
}

export function overallScoreChange(submissions: Submission[]): number | null {
  const first = submissions[0];
  const last = submissions.at(-1);
  if (
    !first?.submitted_at ||
    !last?.submitted_at ||
    !Number.isFinite(Date.parse(first.submitted_at)) ||
    !Number.isFinite(Date.parse(last.submitted_at))
  )
    return null;
  const start = scorePercent(first.scores?.percent);
  const end = scorePercent(last.scores?.percent);
  return start === null || end === null ? null : Math.round((end - start) * 10) / 10;
}

export function downloadComparisonCsv(
  submissions: Submission[],
  rows: ComparisonRow[],
  label: (key: string) => string,
) {
  const sections = new Map(
    submissions.flatMap((submission) =>
      (submission.scores?.sections ?? []).map((section) => [section.key, section.label] as const),
    ),
  );
  const records: unknown[][] = [
    [
      label("Question"),
      ...submissions.map(
        (submission, index) =>
          `#${index + 1} · ${submission.submitted_at ?? label("Not recorded")}`,
      ),
    ],
    [label("Submission ID"), ...submissions.map((submission) => submission.submission_id)],
    [label("Form version"), ...submissions.map((submission) => submission.form_version)],
    [
      label("Overall score (%)"),
      ...submissions.map((submission) => scorePercent(submission.scores?.percent) ?? ""),
    ],
    ...[...sections].map(([key, name]) => [
      name + " (%)",
      ...submissions.map(
        (submission) =>
          scorePercent(
            submission.scores?.sections?.find((section) => section.key === key)?.percent,
          ) ?? "",
      ),
    ]),
    ...rows.map((row) => [
      row.group ? `${row.group} / ${row.label}` : row.label,
      ...row.answers.map((answer) => (answer ? answer.display : label("Not recorded"))),
    ]),
  ];
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const blob = new Blob(["\uFEFF", records.map((row) => row.map(cell).join(",")).join("\r\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "submission-comparison.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
