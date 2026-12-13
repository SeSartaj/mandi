import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { useSession } from "@/lib/session";
import { CancelButton, SaveButton } from "@/components/public/ActionButton";
import { AppErrorState } from "@/components/public/AppErrorState";
import { Can } from "@/components/Can";
import { DialogClose } from "@/components/ui/dialog";
import CustomForm from "@/components/ui/custom/CustomForm";
import FormInput, { EmailInput, PasswordInput } from "@/components/ui/custom/CustomInput";
import { Select } from "@/components/ui/custom/Select";
import { PermissionGroupsHelp } from "@/features/employees/PermissionGroupsHelp";
import { Switch } from "@/components/ui/switch";
import { projectNameMap } from "@/features/employees/projects";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage } from "@/lib/api";
import type { Checklist, CollectionProjectDirectory } from "@/lib/api";
import { notify } from "@/lib/notify";

type EmployeeValues = {
  email: string;
  display_name: string;
  position: string;
  password: string;
  group_ids: string[];
};

type AccessOptions = {
  provinces: { id: number; name: string; name_local: string }[];
  types: { code: string; name: string }[];
};

export default function EmployeeForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { permissions, scope } = useSession();
  const form = useForm<EmployeeValues>({
    defaultValues: {
      email: "",
      display_name: "",
      position: "",
      password: "",
      group_ids: [],
    },
  });

  const canAssignGroups = ["auth.view_group", "accounts.change_user"].every((permission) =>
    permissions.includes(permission),
  );
  const groups = useQuery({
    enabled: canAssignGroups,
    queryKey: ["permission-groups"],
    queryFn: async () =>
      (await api.get<{ id: number; name: string }[]>("/permission-groups/")).data,
    retry: false,
  });

  // A restricted manager may only delegate access they hold themselves, so their
  // own scope is both the starting point and the ceiling for this form.
  const [restrictChecklists, setRestrictChecklists] = useState(
    Boolean(scope?.restrict_checklist_access),
  );
  const [checklistIds, setChecklistIds] = useState<number[]>(scope?.checklist_ids ?? []);
  const [restrictProvinces, setRestrictProvinces] = useState(
    Boolean(scope?.restrict_province_access),
  );
  const [provinceIds, setProvinceIds] = useState<number[]>(scope?.province_ids ?? []);
  const [restrictTypes, setRestrictTypes] = useState(
    Boolean(scope?.restrict_establishment_type_access),
  );
  const [typeIds, setTypeIds] = useState<string[]>(scope?.establishment_type_ids ?? []);

  const options = useApiQuery<AccessOptions>(["access-options"], "/access-options/");
  const checklists = useApiQuery<Checklist[]>(["checklists"], "/checklists/");
  const projects = useApiQuery<CollectionProjectDirectory>(
    ["collection-projects"],
    "/collection/projects/",
  );
  const projectNames = useMemo(() => projectNameMap(projects.data), [projects.data]);

  const checklistGroups = useMemo(() => {
    const grouped = new Map<string, { key: string; name: string; items: Checklist[] }>();
    for (const checklist of checklists.data ?? []) {
      const projectId = checklist.collection.project_id;
      const key = projectId === null ? "undeployed" : String(projectId);
      const name =
        projectId === null
          ? t("Not deployed")
          : (projectNames.get(projectId) ?? t("ODK project {{id}}", { id: projectId }));
      const group = grouped.get(key) ?? { key, name, items: [] };
      group.items.push(checklist);
      grouped.set(key, group);
    }
    return [...grouped.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [checklists.data, projectNames, t]);

  const lockedProvinces = Boolean(scope?.restrict_province_access);
  const lockedTypes = Boolean(scope?.restrict_establishment_type_access);
  const lockedChecklists = Boolean(scope?.restrict_checklist_access);
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const mutation = useMutation({
    mutationFn: (values: EmployeeValues) =>
      api.post("/employees/", {
        ...values,
        group_ids: values.group_ids.map(Number),
        restrict_checklist_access: restrictChecklists,
        checklist_ids: restrictChecklists ? checklistIds : [],
        restrict_province_access: restrictProvinces,
        province_ids: restrictProvinces ? provinceIds : [],
        restrict_establishment_type_access: restrictTypes,
        establishment_type_ids: restrictTypes ? typeIds : [],
      }),
    onSuccess: () => {
      notify.success(t("{{entity}} created.", { entity: t("Employee") }));
      client.invalidateQueries({ queryKey: ["employees"] });
      onClose();
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  return (
    <CustomForm
      busy={mutation.isPending}
      form={form}
      onSubmit={(values) => mutation.mutate(values)}
      className="space-y-4"
    >
      <FormInput
        form={form}
        name="display_name"
        label={t("Full name")}
        rules={{ required: t("Required") }}
      />
      <EmailInput form={form} name="email" label={t("Email")} rules={{ required: t("Required") }} />
      <FormInput form={form} name="position" label={t("Position")} />
      <PasswordInput
        form={form}
        name="password"
        label={t("Password")}
        autoComplete="new-password"
        rules={{ required: t("Required") }}
      />
      {canAssignGroups && groups.error && (
        <AppErrorState message={errorMessage(groups.error)} onRetry={() => groups.refetch()} />
      )}
      <Can permissions={["auth.view_group", "accounts.change_user"]} operator="and">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1">
            <span className="text-sm leading-none font-medium">{t("Permission groups")}</span>
            <PermissionGroupsHelp />
          </div>
          <Select
            form={form}
            name="group_ids"
            ariaLabel={t("Permission groups")}
            options={(groups.data || []).map((group) => ({
              value: String(group.id),
              label: t(group.name),
            }))}
            mode="multiple"
          />
        </div>
      </Can>

      <section className="space-y-4 rounded-xl border p-4">
        <div>
          <h3 className="text-sm font-semibold">{t("Access scope")}</h3>
          <p className="text-muted-foreground text-xs">
            {t(
              "Decide which establishment types, provinces, and checklists this employee can use.",
            )}
          </p>
        </div>
        {options.error && (
          <AppErrorState message={errorMessage(options.error)} onRetry={() => options.refetch()} />
        )}

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">{t("Restrict establishment type access")}</p>
            <p className="text-muted-foreground text-xs">
              {lockedTypes
                ? t("You can only grant the establishment types you have access to.")
                : t("When disabled, all establishment types are allowed.")}
            </p>
          </div>
          <Switch
            checked={restrictTypes}
            onCheckedChange={setRestrictTypes}
            disabled={lockedTypes}
            aria-label={t("Restrict establishment type access")}
          />
        </div>
        {restrictTypes && (
          <div className="grid gap-2 sm:grid-cols-3">
            {(options.data?.types ?? []).map((item) => (
              <label key={item.code} className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={typeIds.includes(item.code)}
                  onChange={() => setTypeIds(toggle(typeIds, item.code))}
                />
                {t(item.name)}
              </label>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-4 border-t pt-4">
          <div>
            <p className="text-sm font-medium">{t("Restrict province access")}</p>
            <p className="text-muted-foreground text-xs">
              {lockedProvinces
                ? t("You can only grant the provinces you have access to.")
                : t("When disabled, all provinces are allowed.")}
            </p>
          </div>
          <Switch
            checked={restrictProvinces}
            onCheckedChange={setRestrictProvinces}
            disabled={lockedProvinces}
            aria-label={t("Restrict province access")}
          />
        </div>
        {restrictProvinces && (
          <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-3">
            {(options.data?.provinces ?? []).map((province) => (
              <label key={province.id} className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={provinceIds.includes(province.id)}
                  onChange={() => setProvinceIds(toggle(provinceIds, province.id))}
                />
                {province.name_local || province.name}
              </label>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-4 border-t pt-4">
          <div>
            <p className="text-sm font-medium">{t("Restrict checklist access")}</p>
            <p className="text-muted-foreground text-xs">
              {lockedChecklists
                ? t("You can only grant the checklists you have access to.")
                : t("When disabled, every checklist allowed by their role is visible.")}
            </p>
          </div>
          <Switch
            checked={restrictChecklists}
            onCheckedChange={setRestrictChecklists}
            disabled={lockedChecklists}
            aria-label={t("Restrict checklist access")}
          />
        </div>
        {restrictChecklists &&
          (checklistGroups.length === 0 ? (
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
                          checked={checklistIds.includes(checklist.id)}
                          onChange={() => setChecklistIds(toggle(checklistIds, checklist.id))}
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
          ))}
      </section>

      <p className="text-muted-foreground text-xs">
        {t(
          "ODK Collect access is issued from the employee profile: open the employee, then share the access QR code.",
        )}
      </p>

      <div className="form-actions">
        <DialogClose asChild>
          <CancelButton type="button" variant="secondary" disabled={mutation.isPending} />
        </DialogClose>
        <SaveButton disabled={mutation.isPending} loading={mutation.isPending} />
      </div>
    </CustomForm>
  );
}
