import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Form } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/custom/CustomInput";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { AppDialog } from "@/components/public/AppDialog";
import { AppErrorState } from "@/components/public/AppErrorState";
import { CancelButton, SaveButton } from "@/components/public/ActionButton";
import { FieldSupport } from "@/components/ui/field-support";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import type { Checklist, EmployeeDetail } from "@/lib/api";

type PermissionGroup = { id: number; name: string };

type Props = {
  employee: EmployeeDetail;
  checklists: Checklist[];
  projectNames: Map<number, string>;
  onClose: () => void;
};

function groupChecklists(
  checklists: Checklist[],
  projectNames: Map<number, string>,
  projectFallback: string,
  undeployedLabel: string,
) {
  const groups = new Map<string, { key: string; name: string; items: Checklist[] }>();
  for (const checklist of checklists) {
    const projectId = checklist.collection.project_id;
    const key = projectId === null ? "undeployed" : String(projectId);
    const name =
      projectId === null
        ? undeployedLabel
        : (projectNames.get(projectId) ?? `${projectFallback} ${projectId}`);
    const group = groups.get(key) ?? { key, name, items: [] };
    group.items.push(checklist);
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => left.name.localeCompare(right.name));
}

export function EmployeeEditDialog({ employee, checklists, projectNames, onClose }: Props) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [name, setName] = useState(employee.display_name);
  const [email, setEmail] = useState(employee.email);
  const [position, setPosition] = useState(employee.position);
  const passwordForm = useForm({ defaultValues: { password: "" } });
  const [active, setActive] = useState(employee.is_active);
  const [groups, setGroups] = useState(employee.groups);
  const [restricted, setRestricted] = useState(employee.restrict_checklist_access);
  const [allowed, setAllowed] = useState(employee.allowed_checklists);
  const [provinceRestricted, setProvinceRestricted] = useState(employee.restrict_province_access);
  const [typeRestricted, setTypeRestricted] = useState(employee.restrict_establishment_type_access);
  const [provinces, setProvinces] = useState(employee.allowed_provinces);
  const [types, setTypes] = useState(employee.allowed_establishment_types);
  const options = useQuery({
    queryKey: ["access-options"],
    queryFn: async () =>
      (
        await api.get<{
          provinces: { id: number; name: string; name_local: string }[];
          types: { code: string; name: string }[];
        }>("/access-options/")
      ).data,
    enabled: !employee.is_superuser,
  });

  const permissionGroups = useQuery({
    queryKey: ["permission-groups"],
    queryFn: async () => (await api.get<PermissionGroup[]>("/permission-groups/")).data,
  });

  const checklistGroups = useMemo(
    () => groupChecklists(checklists, projectNames, t("ODK project"), t("Not deployed")),
    [checklists, projectNames, t],
  );

  const save = useMutation({
    mutationFn: async (revokeAccess: boolean) => {
      const values: Record<string, unknown> = { display_name: name, position };
      if (email !== employee.email) values.email = email;
      const password = passwordForm.getValues("password");
      if (password) values.password = password;
      if (active !== employee.is_active) values.is_active = active;
      if (JSON.stringify(groups) !== JSON.stringify(employee.groups)) values.group_ids = groups;
      if (restricted !== employee.restrict_checklist_access)
        values.restrict_checklist_access = restricted;
      if (JSON.stringify(allowed) !== JSON.stringify(employee.allowed_checklists))
        values.checklist_ids = allowed;
      if (provinceRestricted !== employee.restrict_province_access)
        values.restrict_province_access = provinceRestricted;
      if (typeRestricted !== employee.restrict_establishment_type_access)
        values.restrict_establishment_type_access = typeRestricted;
      if (JSON.stringify(provinces) !== JSON.stringify(employee.allowed_provinces))
        values.province_ids = provinces;
      if (JSON.stringify(types) !== JSON.stringify(employee.allowed_establishment_types))
        values.establishment_type_ids = types;
      if (revokeAccess) values.revoke_collection_access = true;
      return api.patch<EmployeeDetail>(`/employees/${employee.id}/`, values);
    },
    onSuccess: (response) => {
      notify.success(t("{{entity}} updated.", { entity: t("Employee") }));
      client.setQueryData(["employee", String(employee.id), {}], response.data);
      client.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
      client.invalidateQueries({ queryKey: ["employees"] });
      onClose();
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const toggle = (list: number[], id: number) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const scopeChanged =
    provinceRestricted !== employee.restrict_province_access ||
    typeRestricted !== employee.restrict_establishment_type_access ||
    JSON.stringify(provinces) !== JSON.stringify(employee.allowed_provinces) ||
    JSON.stringify(types) !== JSON.stringify(employee.allowed_establishment_types);
  const revokesCollectAccess = scopeChanged && Boolean(employee.has_collection_access);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  return (
    <AppDialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
      title={t("Edit employee")}
      description={t("Update profile, permissions, and checklist access.")}
      size="lg"
      contentClassName="max-h-[90vh] overflow-y-auto"
    >
      <div className="space-y-6 py-2">
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t("Profile")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t("Full name")}</span>
              <Input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t("Email")}</span>
              <Input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t("Position")}</span>
              <Input value={position} onChange={(event) => setPosition(event.target.value)} />
            </label>
            <Form {...passwordForm}>
              <PasswordInput
                form={passwordForm}
                name="password"
                label={t("New password")}
                autoComplete="new-password"
                placeholder={t("Leave blank to keep the current password")}
                containerClassName="sm:col-span-2"
              />
            </Form>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">{t("Active account")}</p>
              <p className="text-muted-foreground text-xs">
                {t("Inactive employees cannot sign in or use collection access.")}
              </p>
            </div>
            <Switch checked={active} onCheckedChange={setActive} aria-label={t("Active account")} />
          </div>
        </section>

        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold">{t("Permission groups")}</h3>
            <p className="text-muted-foreground text-xs">
              {t("Groups grant the backend permissions used by every screen and API action.")}
            </p>
          </div>
          {permissionGroups.isPending ? (
            <p className="text-muted-foreground text-sm">{t("Loading…")}</p>
          ) : permissionGroups.error ? (
            <AppErrorState
              message={errorMessage(permissionGroups.error)}
              onRetry={() => permissionGroups.refetch()}
            />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {(permissionGroups.data ?? []).map((group) => (
                <label
                  key={group.id}
                  className="flex items-start gap-3 rounded-lg border p-3 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={groups.includes(group.id)}
                    onChange={() => setGroups(toggle(groups, group.id))}
                  />
                  <span>
                    <span className="block font-medium">{t(group.name)}</span>
                    <span className="text-muted-foreground text-xs">{t("Role group")}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">{t("Restrict checklist access")}</p>
              <p className="text-muted-foreground text-xs">
                {t("When enabled, only the selected checklists and their submissions are visible.")}
              </p>
            </div>
            <Switch
              checked={restricted}
              onCheckedChange={setRestricted}
              aria-label={t("Restrict checklist access")}
            />
          </div>
          {restricted ? (
            checklistGroups.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("No deployed checklists.")}</p>
            ) : (
              <div className="space-y-4">
                {checklistGroups.map((group) => (
                  <div key={group.key} className="space-y-2">
                    <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                      {group.name}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {group.items.map((checklist) => (
                        <label
                          key={checklist.id}
                          className="flex items-start gap-3 rounded-lg border p-3 text-sm"
                        >
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={allowed.includes(checklist.id)}
                            onChange={() => setAllowed(toggle(allowed, checklist.id))}
                          />
                          <span>
                            <span className="block font-medium">{checklist.name}</span>
                            <code className="text-muted-foreground text-xs">{checklist.code}</code>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("This employee can access all checklists allowed by their role.")}
            </p>
          )}
        </section>

        {/* Superusers always have full access, so scoping only applies to others. */}
        {!employee.is_superuser && (
          <section className="space-y-4 rounded-xl border p-4">
            <h3 className="font-semibold">{t("Establishment access")}</h3>
            {employee.has_collection_access ? (
              <p
                role="status"
                className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm"
              >
                {t(
                  "This employee has ODK Collect access. Saving a change here revokes it, and they must scan a new access QR code before they can collect again. Forms already filled in on their device stay on the device until they are sent with new access.",
                )}
              </p>
            ) : null}
            {options.isPending && <p className="text-muted-foreground text-sm">{t("Loading…")}</p>}
            {options.error && (
              <AppErrorState
                message={errorMessage(options.error)}
                onRetry={() => options.refetch()}
              />
            )}
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{t("Restrict province access")}</p>
                <p className="text-muted-foreground text-xs">
                  {t("When disabled, all provinces are allowed.")}
                </p>
              </div>
              <Switch
                checked={provinceRestricted}
                onCheckedChange={setProvinceRestricted}
                aria-label={t("Restrict province access")}
              />
            </div>
            {provinceRestricted && (
              <div className="space-y-2">
                <p className="text-muted-foreground text-xs">
                  {t("Select at least one province. No selection grants no establishment access.")}
                </p>
                <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-3">
                  {options.data?.provinces.map((p) => (
                    <label key={p.id} className="flex gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={provinces.includes(p.id)}
                        onChange={() => setProvinces(toggle(provinces, p.id))}
                      />
                      {p.name_local || p.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-4 border-t pt-4">
              <div>
                <p className="text-sm font-medium">{t("Restrict establishment type access")}</p>
                <p className="text-muted-foreground text-xs">
                  {t("When disabled, all establishment types are allowed.")}
                </p>
              </div>
              <Switch
                checked={typeRestricted}
                onCheckedChange={setTypeRestricted}
                aria-label={t("Restrict establishment type access")}
              />
            </div>
            {typeRestricted && (
              <div className="space-y-2">
                <p className="text-muted-foreground text-xs">
                  {t("Select at least one type. No selection grants no establishment access.")}
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {options.data?.types.map((item) => (
                    <label key={item.code} className="flex gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={types.includes(item.code)}
                        onChange={() =>
                          setTypes(
                            types.includes(item.code)
                              ? types.filter((v) => v !== item.code)
                              : [...types, item.code],
                          )
                        }
                      />
                      {t(item.name)}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        <FieldSupport error={save.error ? errorMessage(save.error) : undefined} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Badge variant="secondary">{t("Changes apply immediately")}</Badge>
          <CancelButton
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={save.isPending}
          />
          <SaveButton
            type="button"
            loading={save.isPending}
            loadingLabel={t("Saving…")}
            onClick={() => (revokesCollectAccess ? setConfirmRevoke(true) : save.mutate(false))}
          />
        </div>
      </div>

      <AppDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={t("Revoke ODK Collect access?")}
        description={t("The new province and establishment type access applies immediately.")}
        size="sm"
        footer={
          <>
            <CancelButton
              type="button"
              variant="secondary"
              onClick={() => setConfirmRevoke(false)}
              disabled={save.isPending}
            />
            <SaveButton
              type="button"
              label={t("Revoke and save")}
              loading={save.isPending}
              onClick={() => {
                setConfirmRevoke(false);
                save.mutate(true);
              }}
            />
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p>
            {t(
              "This employee's collection access will be revoked before the new establishment access is saved. Their device keeps the forms it already downloaded.",
            )}
          </p>
          <p className="text-muted-foreground">
            {t(
              "Forms filled in but not yet sent stay in ODK Collect on the device. They can be sent once the employee scans a new access QR code from their profile.",
            )}
          </p>
        </div>
      </AppDialog>
    </AppDialog>
  );
}
