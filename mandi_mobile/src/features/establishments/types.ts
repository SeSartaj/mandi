export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };

export type Establishment = {
  id: string;
  name: string;
  kind: string;
  address: string;
  province_name: string | null;
  province_name_local: string | null;
  district_name: string | null;
  district_name_local: string | null;
  inspection_count: number;
  last_inspection_at: string | null;
  inspection_stats?: { total: number; this_year: number; last_submitted_at: string | null };
};

export type InspectionSubmission = {
  id: number;
  establishment_id: string | null;
  checklist_name: string;
  establishment_name: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  scores: { percent: number | null };
};

export type InspectionGroup = {
  checklist_id: number;
  checklist_name: string;
  count: number;
  last_submitted_at: string | null;
  submissions: InspectionSubmission[];
};

export type Checklist = {
  id: number;
  code: string;
  name: string;
  submission_count: number;
  collection: { status: string; form_id: string; url: string | null };
};
