import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { ReviewStatus } from "@/lib/api";

import { REVIEW_LABELS } from "./review-status";

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      className={
        status === "approved"
          ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300"
          : status === "needs_correction"
            ? "border-amber-600/40 bg-amber-600/10 text-amber-800 dark:text-amber-300"
            : status === "rejected"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "text-muted-foreground"
      }
    >
      {t(REVIEW_LABELS[status])}
    </Badge>
  );
}
