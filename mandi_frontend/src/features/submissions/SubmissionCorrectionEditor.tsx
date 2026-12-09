import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Paperclip, PencilLine, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Can } from "@/components/Can";
import { AppDialog } from "@/components/public/AppDialog";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/custom/Select";
import { Textarea } from "@/components/ui/textarea";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage, type Submission, type SubmissionCorrectionEntry } from "@/lib/api";
import { notify } from "@/lib/notify";

type Translations = Record<string, string>;

export type CorrectionChoice = { value: string; label: string; translations?: Translations };

export type CorrectionQuestion = {
  name: string;
  label: string;
  label_translations?: Translations;
  type: string;
  group?: string;
  group_translations?: Translations;
  choices: CorrectionChoice[];
  value: string;
};

export type CorrectionAttachment = {
  name: string;
  label: string;
  label_translations?: Translations;
  type: string;
  group?: string;
  group_translations?: Translations;
  filename: string;
};

type CorrectionForm = {
  id: number;
  provider: string;
  can_correct: boolean;
  questions: CorrectionQuestion[];
  attachments: CorrectionAttachment[];
  corrections: SubmissionCorrectionEntry[];
};

function isAttachment(question: CorrectionQuestion) {
  const kind = question.type.toLowerCase();
  return ["image", "audio", "video", "file"].some((prefix) => kind.startsWith(prefix));
}

function isMultiple(question: CorrectionQuestion) {
  return question.type.toLowerCase().startsWith("select_multiple");
}

function inputType(question: CorrectionQuestion) {
  const kind = question.type.toLowerCase();
  if (kind.startsWith("integer") || kind.startsWith("decimal")) return "number";
  if (kind.startsWith("date")) return "date";
  if (kind.startsWith("time")) return "time";
  return "text";
}

function localized(translations: Translations | undefined, fallback: string, language: string) {
  return translations?.[language] || translations?.ps || translations?.en || fallback;
}

function FileField({
  label,
  current,
  accept,
  file,
  onChange,
}: {
  label: string;
  current: string;
  accept?: string;
  file: File | null | undefined;
  onChange: (file: File | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium break-words">{label}</p>
      <div className="border-input bg-input-bg flex items-center gap-2 rounded-md border px-3 py-1.5">
        <Paperclip className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate" title={file?.name ?? current}>
          {file?.name ?? current}
        </span>
        {file && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label={t("Clear file")}
            onClick={() => onChange(null)}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        )}
        <label className="border-input hover:bg-muted focus-within:ring-ring/50 cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap focus-within:ring-[3px]">
          {file ? t("Choose another file") : t("Choose file")}
          <input
            type="file"
            className="sr-only"
            accept={accept}
            onChange={(event) => onChange(event.target.files?.[0] ?? null)}
          />
        </label>
      </div>
    </div>
  );
}

/** Correct submitted answers through the collection provider. */
export default function SubmissionCorrectionEditor({ submission }: { submission: Submission }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [note, setNote] = useState("");
  const language = (i18n.language || "en").split(/[-_]/)[0].toLowerCase();
  const form = useApiQuery<CorrectionForm>(
    ["submission-corrections", submission.id],
    `/collection-submissions/${submission.id}/corrections/`,
    {},
    { enabled: open },
  );
  const baseline = useMemo(
    () => Object.fromEntries((form.data?.questions ?? []).map((item) => [item.name, item.value])),
    [form.data],
  );
  // Only edited answers are sent; untouched ones are left as they are upstream.
  const changedValues = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(values).filter(([name, value]) => value !== (baseline[name] ?? "")),
      ),
    [values, baseline],
  );
  const changed = Object.keys(changedValues).length > 0;
  const replaced = Object.values(files).some(Boolean);
  const save = useMutation({
    mutationFn: async () => {
      const body = new FormData();
      body.append("changes", JSON.stringify(changedValues));
      body.append("note", note);
      for (const [name, file] of Object.entries(files)) {
        if (file) body.append(`file.${name}`, file);
      }
      return (await api.post(`/collection-submissions/${submission.id}/corrections/`, body)).data;
    },
    onSuccess: () => {
      notify.success(t("Correction saved."), {
        description: t("The submission is back in review with the corrected data."),
      });
      client.invalidateQueries({ queryKey: ["submission", String(submission.id)] });
      client.invalidateQueries({ queryKey: ["submission-corrections", submission.id] });
      client.invalidateQueries({ queryKey: ["submissions"] });
      client.invalidateQueries({ queryKey: ["checklist-submissions"] });
      setOpen(false);
      setValues({});
      setFiles({});
      setNote("");
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  useEffect(() => {
    if (!open || !form.data) return;
    setValues(Object.fromEntries(form.data.questions.map((item) => [item.name, item.value])));
  }, [open, form.data]);

  const sections = useMemo(() => {
    const result: { key: string; label: string; questions: CorrectionQuestion[] }[] = [];
    for (const question of form.data?.questions ?? []) {
      if (isAttachment(question)) continue;
      const key = question.group || "";
      let section = result.find((item) => item.key === key);
      if (!section) {
        section = {
          key,
          label: key ? localized(question.group_translations, key, language) : t("General"),
          questions: [],
        };
        result.push(section);
      }
      section.questions.push(question);
    }
    return result;
  }, [form.data, language, t]);

  const attachmentSections = useMemo(() => {
    const result: { key: string; label: string; attachments: CorrectionAttachment[] }[] = [];
    for (const attachment of form.data?.attachments ?? []) {
      const key = attachment.group || "";
      let section = result.find((item) => item.key === key);
      if (!section) {
        section = {
          key,
          label: key ? localized(attachment.group_translations, key, language) : t("Files"),
          attachments: [],
        };
        result.push(section);
      }
      section.attachments.push(attachment);
    }
    return result;
  }, [form.data, language, t]);

  return (
    <Can permission="integrations.change_collectionsubmission">
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={Boolean(submission.provider && submission.provider !== "odk")}
      >
        <PencilLine aria-hidden="true" />
        {t("Correct data")}
      </Button>
      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Correct submission")}
        description={t(
          "Factual answers can be corrected here. Replace blurry or missing evidence with a new inspection submission.",
        )}
        size="lg"
        contentClassName="max-h-[85vh] overflow-y-auto"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              disabled={save.isPending || (!changed && !replaced)}
              onClick={() => save.mutate()}
            >
              {save.isPending ? t("Saving…") : t("Save correction")}
            </Button>
          </>
        }
      >
        {form.isPending ? (
          <AppLoader label={t("Loading…")} className="py-10" />
        ) : form.error ? (
          <AppErrorState message={errorMessage(form.error)} />
        ) : form.data ? (
          <div className="space-y-6">
            {!form.data.can_correct && (
              <p role="alert" className="text-destructive text-sm">
                {t("This submission cannot be corrected from Mandi.")}
              </p>
            )}
            {sections.map((section) => (
              <section key={section.key || "general"} className="space-y-3">
                <h3 className="text-sm font-semibold tracking-tight">{section.label}</h3>
                <div className="grid gap-3">
                  {section.questions.map((question) => (
                    <label key={question.name} className="block space-y-1 text-sm">
                      <span>
                        {localized(question.label_translations, question.label, language)}
                      </span>
                      {question.type.toLowerCase().startsWith("select_one") &&
                      question.choices.length ? (
                        <Select
                          className="w-full"
                          value={values[question.name] ?? ""}
                          onChange={(value) =>
                            setValues((previous) => ({
                              ...previous,
                              [question.name]: String(value),
                            }))
                          }
                          options={[
                            { value: "", label: t("Empty") },
                            ...question.choices.map((choice) => ({
                              value: choice.value,
                              label: localized(choice.translations, choice.label, language),
                            })),
                          ]}
                        />
                      ) : isMultiple(question) ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {question.choices.map((choice) => {
                            const selected = (values[question.name] ?? "")
                              .split(/\s+/)
                              .filter(Boolean);
                            return (
                              <label key={choice.value} className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  className="size-4"
                                  checked={selected.includes(choice.value)}
                                  onChange={(event) =>
                                    setValues((previous) => {
                                      const next = new Set(selected);
                                      if (event.target.checked) next.add(choice.value);
                                      else next.delete(choice.value);
                                      return {
                                        ...previous,
                                        [question.name]: Array.from(next).join(" "),
                                      };
                                    })
                                  }
                                />
                                {localized(choice.translations, choice.label, language)}
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <Input
                          type={inputType(question)}
                          step={
                            question.type.toLowerCase().startsWith("decimal") ? "any" : undefined
                          }
                          value={values[question.name] ?? ""}
                          onChange={(event) =>
                            setValues((previous) => ({
                              ...previous,
                              [question.name]: event.target.value,
                            }))
                          }
                        />
                      )}
                    </label>
                  ))}
                </div>
              </section>
            ))}
            {attachmentSections.length > 0 && (
              <section className="space-y-4 border-t pt-4">
                <h3 className="text-sm font-semibold tracking-tight">{t("Files")}</h3>
                {attachmentSections.map((section) => (
                  <div key={section.key || "files"} className="space-y-2">
                    {attachmentSections.length > 1 && (
                      <h4 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                        {section.label}
                      </h4>
                    )}
                    {section.attachments.map((attachment) => (
                      <FileField
                        key={attachment.name}
                        label={localized(attachment.label_translations, attachment.label, language)}
                        current={attachment.filename}
                        accept={
                          attachment.type.toLowerCase().startsWith("image") ? "image/*" : undefined
                        }
                        file={files[attachment.name]}
                        onChange={(file) =>
                          setFiles((previous) => ({ ...previous, [attachment.name]: file }))
                        }
                      />
                    ))}
                  </div>
                ))}
              </section>
            )}
            <label className="block space-y-1 border-t pt-4 text-sm">
              <span>{t("Reason for correction")}</span>
              <Textarea
                value={note}
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
                placeholder={t("What changed and why")}
              />
            </label>
            {form.data.corrections.length > 0 && (
              <details className="text-sm">
                <summary>{t("Correction history")}</summary>
                <ul className="mt-2 space-y-2">
                  {form.data.corrections.map((row) => (
                    <li key={row.id} className="text-muted-foreground">
                      {row.actor_name ?? t("System")} ·{" "}
                      {row.changes
                        .map((change) => {
                          const label = localized(
                            change.label_translations,
                            change.label,
                            language,
                          );
                          const current = change.current || "—";
                          return change.previous === null
                            ? `${label}: ${current}`
                            : `${label}: ${change.previous || "—"} → ${current}`;
                        })
                        .join(", ")}
                      {row.note ? ` · ${row.note}` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : null}
      </AppDialog>
    </Can>
  );
}
