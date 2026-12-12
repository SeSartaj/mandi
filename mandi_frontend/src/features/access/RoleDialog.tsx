import { Check, Loader2, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppDialog } from "@/components/public/AppDialog";
import { AppErrorState } from "@/components/public/AppErrorState";
import { CancelButton, SaveButton } from "@/components/public/ActionButton";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api";
import {
  actionLabel,
  groupPermissions,
  modelLabel,
  type GroupDirectory,
  type PermissionEntry,
  type RoleGroup,
} from "@/features/access/permissions";

type Props = {
  directory: GroupDirectory;
  role: RoleGroup | null;
  onClose: () => void;
  onSave: (values: { name: string; permission_ids: number[] }, id: number | null) => void;
  onDelete?: (id: number) => void;
  busy: boolean;
  canEdit: boolean;
  error?: unknown;
};

/** Create or edit a role: name plus a grouped, searchable permission picker. */
export function RoleDialog({
  directory,
  role,
  onClose,
  onSave,
  onDelete,
  busy,
  canEdit,
  error,
}: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(role?.name ?? "");
  const [selected, setSelected] = useState<number[]>(role?.permission_ids ?? []);
  const [search, setSearch] = useState("");
  const [showTechnical, setShowTechnical] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const areas = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const permissions = directory.permissions.filter(
      (permission) =>
        !needle ||
        permission.name.toLowerCase().includes(needle) ||
        permission.code.toLowerCase().includes(needle),
    );
    return groupPermissions(permissions, showTechnical);
  }, [directory.permissions, search, showTechnical]);

  const toggle = (permission: PermissionEntry) =>
    setSelected((current) =>
      current.includes(permission.id)
        ? current.filter((id) => id !== permission.id)
        : [...current, permission.id],
    );

  const toggleArea = (permissions: PermissionEntry[]) => {
    const ids = permissions.map((permission) => permission.id);
    const allSelected = ids.every((id) => selected.includes(id));
    setSelected((current) =>
      allSelected
        ? current.filter((id) => !ids.includes(id))
        : Array.from(new Set([...current, ...ids])),
    );
  };

  const summary = useMemo(() => {
    const areasWithSelection = new Set(
      directory.permissions
        .filter((permission) => selected.includes(permission.id))
        .map((permission) => actionLabel(permission)),
    );
    return areasWithSelection.size;
  }, [directory.permissions, selected]);

  return (
    <AppDialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
      title={role ? t("Edit role") : t("New role")}
      description={t("Choose what people in this role can see and do.")}
      size="xl"
      contentClassName="max-h-[90vh] overflow-y-auto"
      footer={
        <>
          {role && onDelete ? (
            <button
              type="button"
              className="text-destructive me-auto inline-flex items-center gap-2 text-sm font-medium disabled:opacity-50"
              disabled={busy || !canEdit}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              {t("Delete role")}
            </button>
          ) : null}
          <CancelButton type="button" variant="secondary" onClick={onClose} />
          <SaveButton
            type="button"
            loading={busy}
            disabled={!canEdit || !name.trim() || selected.length === 0}
            onClick={() =>
              onSave({ name: name.trim(), permission_ids: selected }, role?.id ?? null)
            }
          />
        </>
      }
    >
      <div className="space-y-5">
        {error ? <AppErrorState message={errorMessage(error)} /> : null}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-end">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{t("Role name")}</span>
            <Input
              value={name}
              placeholder={t("For example: Kabul pharmacy reviewers")}
              onChange={(event) => setName(event.target.value)}
              disabled={!canEdit}
            />
          </label>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary">
              {t("{{count}} permissions selected", { count: selected.length })}
            </Badge>
            <span>{t("Members: {{count}}", { count: role?.member_count ?? 0 })}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            className="max-w-xs"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Search permissions")}
            aria-label={t("Search permissions")}
          />
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showTechnical}
              onChange={(event) => setShowTechnical(event.target.checked)}
            />
            {t("Show technical permissions")}
          </label>
          {summary > 0 ? (
            <span className="text-muted-foreground text-xs">
              {t("Covers {{count}} actions", { count: summary })}
            </span>
          ) : null}
        </div>

        <div className="space-y-4">
          {areas.map((area) => {
            const ids = area.permissions.map((permission) => permission.id);
            const allSelected = ids.every((id) => selected.includes(id));
            return (
              <section key={area.key} className="rounded-xl border">
                <header className="border-b px-3 py-2">
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => toggleArea(area.permissions)}
                      disabled={!canEdit}
                      aria-label={t("Select all {{area}}", { area: t(area.label) })}
                    />
                    {t(area.label)}
                    <span className="text-muted-foreground font-normal">
                      ({ids.filter((id) => selected.includes(id)).length}/{ids.length})
                    </span>
                  </label>
                </header>
                <ul className="grid gap-1 p-2 sm:grid-cols-2">
                  {area.permissions.map((permission) => {
                    const active = selected.includes(permission.id);
                    return (
                      <li key={permission.id}>
                        <label
                          className={`flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm ${
                            active ? "bg-primary/10" : "hover:bg-muted"
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={active}
                            onChange={() => toggle(permission)}
                            disabled={!canEdit}
                          />
                          <span className="min-w-0">
                            <span className="font-medium">
                              {t(actionLabel(permission))} · {t(modelLabel(permission))}
                            </span>
                            <span className="text-muted-foreground block text-xs" dir="ltr">
                              {permission.code}
                            </span>
                          </span>
                          {active ? (
                            <Check
                              className="text-primary ms-auto size-4 shrink-0"
                              aria-hidden="true"
                            />
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {areas.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("No permissions match the search.")}</p>
          ) : null}
        </div>
      </div>

      <AppDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("Delete this role?")}
        description={t(
          "People in this role lose its permissions immediately. This cannot be undone.",
        )}
        size="sm"
        footer={
          <>
            <CancelButton
              type="button"
              variant="secondary"
              onClick={() => setConfirmDelete(false)}
            />
            <button
              type="button"
              className="bg-destructive text-destructive-foreground inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium"
              onClick={() => {
                setConfirmDelete(false);
                if (role && onDelete) onDelete(role.id);
              }}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              {t("Delete role")}
            </button>
          </>
        }
      >
        <p className="text-sm">
          {t("Members: {{count}}", { count: role?.member_count ?? 0 })}{" "}
          {t("They keep their account but lose the permissions granted here.")}
        </p>
      </AppDialog>
    </AppDialog>
  );
}
