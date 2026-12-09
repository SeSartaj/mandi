import { History } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { SubmissionMedia } from "@/features/checklists/SubmissionMedia";
import type { SubmissionCorrectionEntry, SubmissionCorrectionFile } from "@/lib/api";

export type AnswerChange = {
  id: number;
  actor: string | null;
  at: string;
  note: string;
  previous: string | null;
  current: string;
};

export type AnswerCorrection = {
  entries: AnswerChange[];
  previousFiles: SubmissionCorrectionFile[];
  filesReplaced: boolean;
  changed: boolean;
};

/** Corrections indexed by question name, newest change first. */
export function useCorrectionIndex(corrections: SubmissionCorrectionEntry[]) {
  return useMemo(() => {
    const index = new Map<string, AnswerCorrection>();
    for (const entry of corrections) {
      for (const change of entry.changes) {
        const item = index.get(change.name) ?? {
          entries: [],
          previousFiles: [],
          filesReplaced: false,
          changed: false,
        };
        item.entries.push({
          id: entry.id,
          actor: entry.actor_name,
          at: entry.created_at,
          note: entry.note,
          previous: change.previous,
          current: change.current,
        });
        index.set(change.name, item);
      }
      for (const name of entry.replaced_files) {
        const item = index.get(name) ?? {
          entries: [],
          previousFiles: [],
          filesReplaced: false,
          changed: false,
        };
        item.filesReplaced = true;
        item.previousFiles.push(
          ...entry.previous_files.filter((file) => file.name === name && file.url),
        );
        index.set(name, item);
      }
    }
    for (const item of index.values()) {
      const first = item.entries[0];
      const origin = item.entries[item.entries.length - 1]?.previous;
      // Changed and then set back to its original value: history yes, badge no.
      // When the original value was never recorded, the answer stays marked.
      item.changed =
        item.filesReplaced || (first ? origin === null || first.current !== origin : false);
    }
    return index;
  }, [corrections]);
}

/** Inline note under an answer: what it was before, and who changed it. */
export default function CorrectedAnswer({ answer }: { answer: AnswerCorrection }) {
  const { t } = useTranslation();
  const latest = answer.entries[0];
  const history = answer.entries;

  if (!latest && !answer.filesReplaced) return null;

  return (
    <div className="space-y-1 text-xs">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
        {latest ? (
          <>
            {latest.previous !== null ? (
              <>
                <span>
                  {t("Was")} <span className="line-through">{latest.previous || "—"}</span>
                </span>
                <span>·</span>
              </>
            ) : null}
            <span>{latest.actor ?? t("System")}</span>
            <span>·</span>
            <SystemDateTime value={latest.at} includeTime />
          </>
        ) : null}
        {answer.filesReplaced ? <Badge variant="secondary">{t("File replaced")}</Badge> : null}
      </div>
      {answer.previousFiles.length > 0 ? (
        <details className="text-muted-foreground">
          <summary className="text-link inline-flex cursor-pointer items-center gap-1">
            <History className="size-3" aria-hidden="true" />
            {t("Previous file")}
          </summary>
          <div className="mt-2 space-y-2">
            {answer.previousFiles.map((file) => (
              <div key={file.url} className="space-y-1">
                <p className="text-xs">{file.filename}</p>
                <SubmissionMedia url={file.url} kind={file.kind} filename={file.filename} compact />
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {history.length > 1 || history.some((entry) => entry.note) ? (
        <details className="text-muted-foreground">
          <summary className="text-link inline-flex cursor-pointer items-center gap-1">
            <History className="size-3" aria-hidden="true" />
            {t("Show earlier values")}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {history.map((entry) => (
              <li key={`${entry.id}-${entry.at}`}>
                <SystemDateTime value={entry.at} includeTime /> · {entry.actor ?? t("System")}
                {entry.previous !== null ? (
                  <>
                    {" · "}
                    <span className="line-through">{entry.previous || "—"}</span>
                    {" → "}
                    <span>{entry.current || "—"}</span>
                  </>
                ) : (
                  <>
                    {" · "}
                    {entry.current || "—"}
                  </>
                )}
                {entry.note ? ` · ${entry.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
