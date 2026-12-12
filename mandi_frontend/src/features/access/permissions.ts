export type PermissionEntry = {
  id: number;
  name: string;
  code: string;
  app_label: string;
  model: string;
  codename: string;
};

export type RoleGroup = {
  id: number;
  name: string;
  permission_ids: number[];
  member_count: number;
};

export type GroupDirectory = {
  groups: RoleGroup[];
  permissions: PermissionEntry[];
};

/**
 * Curated, user-facing areas. Everything else is technical plumbing (sessions,
 * cursors, mappings) and stays behind the "technical permissions" switch.
 */
export const PERMISSION_AREAS: {
  key: string;
  label: string;
  models: string[];
}[] = [
  {
    key: "establishments",
    label: "Establishments",
    models: ["establishment", "sourcelink", "externalsystem"],
  },
  { key: "checklists", label: "Checklists", models: ["checklist", "inspectiontarget"] },
  { key: "tasks", label: "Follow-up tasks", models: ["inspectiontask"] },
  { key: "submissions", label: "Submissions", models: ["collectionsubmission"] },
  { key: "employees", label: "Employees and access", models: ["user"] },
  { key: "groups", label: "Permission groups", models: ["group"] },
  { key: "audit", label: "Audit log", models: ["auditevent"] },
];

const ACTION_LABELS: Record<string, string> = {
  view: "View",
  add: "Create",
  change: "Edit",
  delete: "Delete",
  deploy: "Deploy and publish",
  review: "Review",
  export: "Export",
};

const CUSTOM_ACTIONS: Record<string, string> = {
  review_collectionsubmission: "Review submissions",
  change_collectionsubmission: "Correct submissions",
  deploy_checklist: "Deploy checklists",
  view_externalsystem: "View external systems",
};

/** "view_establishment" -> "View", "deploy_checklist" -> "Deploy and publish". */
export function actionLabel(permission: PermissionEntry) {
  const custom = CUSTOM_ACTIONS[permission.codename];
  if (custom) return custom;
  const action = permission.codename.split("_")[0];
  return ACTION_LABELS[action] ?? permission.codename;
}

const MODEL_LABELS: Record<string, string> = {
  establishment: "Establishment",
  sourcelink: "Registry link",
  externalsystem: "External system",
  checklist: "Checklist",
  inspectiontarget: "Inspection target",
  inspectiontask: "Follow-up task",
  collectionsubmission: "Submission",
  user: "Employee",
  group: "Role",
  auditevent: "Audit entry",
};

/** Human name of the thing a permission acts on. */
export function modelLabel(permission: PermissionEntry) {
  return MODEL_LABELS[permission.model] ?? permission.model;
}

export function areaKey(permission: PermissionEntry) {
  const area = PERMISSION_AREAS.find((entry) => entry.models.includes(permission.model));
  return area?.key ?? "technical";
}

export type Area = { key: string; label: string; permissions: PermissionEntry[] };

/** Group permissions by area, curated areas first, technical ones last. */
export function groupPermissions(
  permissions: PermissionEntry[],
  includeTechnical: boolean,
): Area[] {
  const areas: Area[] = PERMISSION_AREAS.map((entry) => ({
    key: entry.key,
    label: entry.label,
    permissions: [],
  }));
  const technical: Area = { key: "technical", label: "Technical", permissions: [] };
  for (const permission of permissions) {
    const key = areaKey(permission);
    if (key === "technical") {
      technical.permissions.push(permission);
      continue;
    }
    const area = areas.find((entry) => entry.key === key);
    area?.permissions.push(permission);
  }
  const filled = areas.filter((area) => area.permissions.length > 0);
  if (technical.permissions.length > 0 && includeTechnical) filled.push(technical);
  return filled;
}
