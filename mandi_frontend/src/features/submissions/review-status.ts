import type { ReviewStatus } from "@/lib/api";

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  needs_correction: "Needs correction",
  rejected: "Rejected",
};
