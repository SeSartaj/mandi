import type { Submission } from "@/lib/api";

export function localizedFormText(
  translations: Record<string, string> | undefined,
  fallback: string,
  locale: string,
) {
  const language = locale.split(/[-_]/)[0].toLowerCase();
  return translations?.[language] || fallback;
}

export function localizeSubmission(submission: Submission, locale: string): Submission {
  const text = (translations: Record<string, string> | undefined, fallback: string) =>
    localizedFormText(translations, fallback, locale);
  return {
    ...submission,
    answers: (submission.answers ?? []).map((answer) => ({
      ...answer,
      label: text(answer.label_translations, answer.label),
      display: text(answer.display_translations, answer.display),
      group: text(answer.group_translations, answer.group),
    })),
    scores: submission.scores && {
      ...submission.scores,
      sections: (submission.scores.sections ?? []).map((section) => ({
        ...section,
        label: text(section.label_translations, section.label),
      })),
    },
  };
}
