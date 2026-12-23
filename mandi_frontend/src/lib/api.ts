import axios from "axios";
import i18next from "i18next";
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api/v1",
});
api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("mandi-token");
  if (token) config.headers.Authorization = `Token ${token}`;
  return config;
});
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const token = sessionStorage.getItem("mandi-token");
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      token &&
      error.config?.headers.Authorization === `Token ${token}`
    ) {
      sessionStorage.removeItem("mandi-token");
      window.dispatchEvent(new Event("mandi-session-expired"));
    }
    return Promise.reject(error);
  },
);

export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (!error.response)
      return i18next.t("Cannot reach Mandi. Check your connection and try again.");
    if (error.response.status >= 500)
      return i18next.t("Mandi is temporarily unavailable. Please try again shortly.");
    if (error.response.status === 404)
      return i18next.t("This record could not be found. It may have been removed.");
    const data = error.response.data;
    if (typeof data?.detail === "string") return data.detail;
    if (typeof data === "string") return data;
    if (Array.isArray(data)) {
      const messages = data.filter((item) => typeof item === "string");
      if (messages.length) return messages.join(" · ");
    }
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const messages = Object.entries(data).flatMap(([key, value]) => {
        const items = Array.isArray(value) ? value : [value];
        const text = items.filter((item) => typeof item === "string").join(", ");
        if (!text) return [];
        return key === "non_field_errors"
          ? [text]
          : [`${i18next.t(key.replaceAll("_", " "))}: ${text}`];
      });
      if (messages.length) return messages.join(" · ");
    }
  }
  return i18next.t("Something went wrong. Please try again.");
}

export function fileUrl(path: string | null | undefined): string {
  if (!path) return "";
  try {
    return new URL(path, new URL(api.defaults.baseURL ?? "/", window.location.origin)).toString();
  } catch {
    return path;
  }
}

/** Resolve a path relative to the API root, e.g. a signed source-document link. */
export function apiUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const base = (api.defaults.baseURL || "/api/v1").replace(/\/$/, "");
  return `${base}/${path.replace(/^\//, "")}`;
}
export type Employee = {
  id: number;
  username: string;
  email: string;
  display_name: string;
  position: string;
  is_active: boolean;
  is_staff: boolean;
  groups: number[];
  restrict_checklist_access: boolean;
  allowed_checklists: number[];
  is_superuser: boolean;
  restrict_province_access: boolean;
  restrict_establishment_type_access: boolean;
  allowed_provinces: number[];
  allowed_establishment_types: string[];
};
export type EmployeeGroupInfo = {
  id: number;
  name: string;
  permissions: string[];
};
export type EmployeeChecklistInfo = {
  id: number;
  code: string;
  name: string;
};
export type EmployeeDetail = Employee & {
  is_superuser: boolean;
  has_collection_access?: boolean;
  date_joined: string;
  last_login: string | null;
  groups_info: EmployeeGroupInfo[];
  allowed_checklists_info: EmployeeChecklistInfo[];
};
export type GrantSummary = {
  grant_id: number;
  checklist_id: number;
  checklist_name: string;
};
export type CollectorCredential = {
  credential_id?: number;
  can_revoke?: boolean;
  project_id: number;
  project_name?: string | null;
  remote_id: string;
  checklists: GrantSummary[];
};
export type NewCollectorCredential = CollectorCredential & {
  server_url: string;
  qr?: string;
  message?: string;
};
export type ProvisionResult = {
  credentials: NewCollectorCredential[];
  added: GrantSummary[];
  unchanged: GrantSummary[];
};
export type WebFormLinkEntry = {
  checklist_id: number;
  checklist_name: string;
  project_id: number;
  link_id: string | null;
  url: string | null;
  qr: string | null;
};
export type WebFormPortalLink = {
  url: string | null;
  qr: string | null;
  checklist_count: number;
};
export type CollectionProject = {
  id: number;
  name: string;
  archived: boolean;
};
export type CollectionProjectDirectory = {
  available: boolean;
  projects: CollectionProject[];
  error: string;
};
export type AccessScope = {
  restrict_province_access: boolean;
  province_ids: number[];
  restrict_establishment_type_access: boolean;
  establishment_type_ids: string[];
  restrict_checklist_access: boolean;
  checklist_ids: number[];
};
export type Session = {
  user: Employee;
  permissions: string[];
  mfa_required?: boolean;
  mfa_enabled?: boolean;
  scope?: AccessScope;
};
export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };
export type Establishment = {
  id: string;
  name: string;
  kind: string;
  province: string | null;
  province_name: string | null;
  province_name_local: string | null;
  district: string | null;
  district_name: string | null;
  district_name_local: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  source_links: SourceLink[];
  primary_source?: string | null;
  inspection_count?: number;
  last_inspection_at?: string | null;
  inspection_stats?: {
    total: number;
    this_year: number;
    last_submitted_at: string | null;
  };
  created_at: string;
  updated_at: string;
};
export type SourceLink = {
  id: number;
  source: string;
  external_id: string;
  details: Record<string, unknown>;
  linked_at: string;
  is_primary?: boolean;
  last_synced_at?: string | null;
};
export type EstablishmentType = {
  code: string;
  name: string;
  is_active: boolean;
};
export type DashboardSummary = {
  establishment_count: number;
  employee_count: number | null;
  submission_count: number;
  submissions_today: number;
  submissions_this_week: number;
  submissions_this_month: number;
  submission_series: { date: string; count: number }[];
  establishment_types: {
    code: string;
    name: string;
    total: number;
    inspected: number;
  }[];
};
export type DashboardEmployeeActivity = {
  id: number;
  name: string;
  username: string;
  position: string;
  submission_count: number;
};
export type ChecklistQuestion = {
  name: string;
  label: string;
  label_translations?: Record<string, string>;
  type: string;
  group: string;
  group_translations?: Record<string, string>;
  choices: { value: string; label: string; translations?: Record<string, string> }[];
};
export type SubmissionGroup = {
  checklist_id: number;
  checklist_name: string;
  count: number;
  last_submitted_at: string | null;
  submissions: Submission[];
};
export type OdkProject = {
  id: number;
  name: string;
  description: string;
  archived: boolean;
};
export type Checklist = {
  require_location: boolean;
  require_photo: boolean;
  is_test: boolean;
  minimum_duration: number;
  id: number;
  code: string;
  name: string;
  xlsform: string | null;
  collection: {
    provider: string;
    project_id: number | null;
    form_id: string;
    status: "not_deployed" | "deploying" | "deployed" | "failed";
    error: string;
    deployed_at: string | null;
    url: string | null;
  };
  submission_count?: number;
  created_at: string;
  updated_at: string;
};
export type SubmissionScoreSection = {
  key: string;
  label: string;
  label_translations?: Record<string, string>;
  score: number;
  max: number | null;
  percent: number | null;
};
export type SubmissionScores = {
  sections: SubmissionScoreSection[];
  score: number | null;
  max: number | null;
  percent: number | null;
};
export type SubmissionAnswerMedia = {
  index: number;
  filename: string;
  mimetype: string;
  kind: MediaKind;
  url: string | null;
};
export type MediaKind = "image" | "audio" | "video" | "pdf" | "file";
export type SubmissionAttachment = {
  index: number;
  filename: string;
  basename: string;
  mimetype: string;
  kind: MediaKind;
  url: string;
};
export type SubmissionAnswer = {
  name: string;
  label: string;
  label_translations?: Record<string, string>;
  value: unknown;
  display: string;
  display_translations?: Record<string, string>;
  type: string;
  group: string;
  group_translations?: Record<string, string>;
  accuracy?: number | null;
  media: SubmissionAnswerMedia[];
};
export type SubmissionFinding = {
  category: string;
  label: string;
  label_translations: Record<string, string>;
  note: string;
  has_evidence: boolean;
  media: SubmissionAnswerMedia[];
};
export type ReviewStatus = "pending" | "approved" | "needs_correction" | "rejected";
export type SubmissionReviewEvent = {
  id: number;
  status: ReviewStatus;
  reviewer_name: string | null;
  reviewed_at: string;
  notes: string;
  revision: number;
};
export type SubmissionCorrectionChange = {
  name: string;
  label: string;
  label_translations?: Record<string, string>;
  previous: string | null;
  current: string;
};
export type SubmissionCorrectionFile = {
  name: string;
  label: string;
  filename: string;
  url: string;
  kind: MediaKind;
};
export type SubmissionCorrectionEntry = {
  id: number;
  actor_name: string | null;
  note: string;
  created_at: string;
  previous_version: string;
  new_version: string;
  replaced_files: string[];
  previous_files: SubmissionCorrectionFile[];
  recalculated_fields: number;
  changes: SubmissionCorrectionChange[];
};
export type Submission = {
  historical_schema_available?: boolean;
  quality_warnings?: string[];
  correction_assignee?: number | null;
  correction_due?: string | null;
  correction?: {
    id: number;
    previous_version: string;
    new_version: string;
    changes: Record<string, string>;
    replaced_files: string[];
    recalculated_fields: number;
  };
  review: {
    status: ReviewStatus;
    reviewed_by: number | null;
    reviewer_name: string | null;
    reviewed_at: string | null;
    notes: string;
    revision: number;
  };
  id: number;
  asset_uid: string;
  provider?: string;
  submission_id: string;
  establishment_id: string | null;
  establishment_name: string | null;
  establishment_kind: string | null;
  checklist_id: number | null;
  checklist_name: string | null;
  submitted_by?: string | null;
  form_version: string;
  submitted_at: string | null;
  entry?: SubmissionEntry;
  scores: SubmissionScores;
  answers: SubmissionAnswer[];
  findings?: SubmissionFinding[];
  findings_reported?: boolean | null;
  attachments: SubmissionAttachment[];
  corrections?: SubmissionCorrectionEntry[];
  form_url: string | null;
  data: Record<string, unknown>;
};
export type SubmissionEntry = {
  started_at: string | null;
  finished_at: string | null;
  duration_seconds: number | null;
  location: { latitude: number; longitude: number; accuracy: number | null } | null;
};
export type SubmissionActivityData = {
  entry: SubmissionEntry;
  audit: {
    status: "available" | "not_recorded" | "unavailable" | "invalid";
    starts: number | null;
    exits: number | null;
    resumes: number | null;
    outside_seconds: number | null;
    interruptions: { left_at: string; returned_at: string; seconds: number }[];
    events: { type: string; at: string; terminal?: boolean }[];
  };
};
