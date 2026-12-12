import { KeyRound, Loader2, Plus, ShieldCheck, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import AppTable from "@/components/public/AppTable";
import PageHeader from "@/components/public/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RoleDialog } from "@/features/access/RoleDialog";
import {
  actionLabel,
  areaKey,
  groupPermissions,
  modelLabel,
  PERMISSION_AREAS,
  type GroupDirectory,
  type RoleGroup,
} from "@/features/access/permissions";
import { useApiQuery } from "@/features/shared/api";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";
import { useSession } from "@/lib/session";

export default function AccessPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = useSession();
  const isSuperuser = Boolean(session.user?.is_superuser);
  const canView = isSuperuser || (session.permissions ?? []).includes("auth.view_group");
  const [tab, setTab] = useState("roles");
  const [editing, setEditing] = useState<RoleGroup | null>(null);
  const [creating, setCreating] = useState(false);
  const [roleSearch, setRoleSearch] = useState("");
  const [permissionSearch, setPermissionSearch] = useState("");
  const [showTechnical, setShowTechnical] = useState(false);

  const directory = useApiQuery<GroupDirectory>(
    ["group-management"],
    "/group-management/",
    {},
    { enabled: canView },
  );

  const save = useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: number | null;
      values: { name: string; permission_ids: number[] };
    }) =>
      id === null
        ? api.post("/group-management/", values)
        : api.patch(`/group-management/${id}/`, values),
    onSuccess: () => {
      notify.success(t("Role saved."));
      client.invalidateQueries({ queryKey: ["group-management"] });
      client.invalidateQueries({ queryKey: ["permission-groups"] });
      setEditing(null);
      setCreating(false);
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/group-management/${id}/`),
    onSuccess: () => {
      notify.success(t("Role deleted."));
      client.invalidateQueries({ queryKey: ["group-management"] });
      client.invalidateQueries({ queryKey: ["permission-groups"] });
      setEditing(null);
    },
    onError: (error) =>
      notify.error(t("Could not complete the action."), {
        description: errorMessage(error),
      }),
  });

  const roles = useMemo(() => {
    const needle = roleSearch.trim().toLowerCase();
    return (directory.data?.groups ?? []).filter(
      (role) => !needle || role.name.toLowerCase().includes(needle),
    );
  }, [directory.data?.groups, roleSearch]);

  const permissionAreas = useMemo(() => {
    const needle = permissionSearch.trim().toLowerCase();
    const permissions = (directory.data?.permissions ?? []).filter(
      (permission) =>
        !needle ||
        permission.name.toLowerCase().includes(needle) ||
        permission.code.toLowerCase().includes(needle),
    );
    return groupPermissions(permissions, showTechnical);
  }, [directory.data?.permissions, permissionSearch, showTechnical]);

  const roleAreas = (role: RoleGroup) => {
    const ids = new Set(role.permission_ids);
    const keys = new Set<string>();
    for (const permission of directory.data?.permissions ?? []) {
      if (ids.has(permission.id)) keys.add(areaKey(permission));
    }
    const labels = PERMISSION_AREAS.filter((area) => keys.has(area.key)).map((area) =>
      t(area.label),
    );
    if (keys.has("technical")) labels.push(t("Technical"));
    return labels;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<ShieldCheck aria-hidden="true" />}
        title={t("Roles and permissions")}
        description={t("Decide what each role can see and do in Mandi.")}
        actions={
          isSuperuser ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              {t("New role")}
            </Button>
          ) : undefined
        }
      />

      {directory.isPending ? (
        <AppLoader label={t("Loading…")} className="py-16" />
      ) : directory.error ? (
        <AppErrorState
          message={errorMessage(directory.error)}
          onRetry={() => directory.refetch()}
        />
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="roles">{t("Roles")}</TabsTrigger>
            <TabsTrigger value="permissions">{t("Permissions")}</TabsTrigger>
          </TabsList>

          <TabsContent value="roles" className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Input
                className="max-w-xs"
                value={roleSearch}
                onChange={(event) => setRoleSearch(event.target.value)}
                placeholder={t("Search roles")}
                aria-label={t("Search roles")}
              />
              <Badge variant="secondary">
                {t("{{count}} roles", { count: directory.data.groups.length })}
              </Badge>
            </div>

            <AppTable>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Role")}</TableHead>
                  <TableHead className="w-28">{t("Members")}</TableHead>
                  <TableHead>{t("Covers")}</TableHead>
                  <TableHead className="w-32 text-end">
                    <span className="sr-only">{t("Actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roles.map((role) => (
                  <TableRow key={role.id}>
                    <TableCell className="font-medium whitespace-normal">{t(role.name)}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="text-muted-foreground size-4" aria-hidden="true" />
                        {role.member_count}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-wrap gap-1">
                        {roleAreas(role).length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          roleAreas(role).map((label) => (
                            <Badge key={label} variant="secondary">
                              {label}
                            </Badge>
                          ))
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditing(role)}
                        disabled={!isSuperuser}
                      >
                        <KeyRound className="size-4" aria-hidden="true" />
                        {isSuperuser ? t("Edit") : t("View")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {roles.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground py-8 text-center">
                      {t("No roles match the search.")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </AppTable>
          </TabsContent>

          <TabsContent value="permissions" className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Input
                className="max-w-xs"
                value={permissionSearch}
                onChange={(event) => setPermissionSearch(event.target.value)}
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
            </div>

            <div className="space-y-5">
              {permissionAreas.map((area) => (
                <section key={area.key} className="space-y-2">
                  <h2 className="text-sm font-semibold tracking-tight">{t(area.label)}</h2>
                  <AppTable>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-56">{t("Action")}</TableHead>
                        <TableHead>{t("Description")}</TableHead>
                        <TableHead className="w-72">{t("Code")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {area.permissions.map((permission) => (
                        <TableRow key={permission.id}>
                          <TableCell className="whitespace-normal">
                            {t(actionLabel(permission))} · {t(modelLabel(permission))}
                          </TableCell>
                          <TableCell className="whitespace-normal">{permission.name}</TableCell>
                          <TableCell>
                            <code className="text-muted-foreground text-xs" dir="ltr">
                              {permission.code}
                            </code>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </AppTable>
                </section>
              ))}
              {permissionAreas.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("No permissions match the search.")}
                </p>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>
      )}

      {(creating || editing) && directory.data ? (
        <RoleDialog
          directory={directory.data}
          role={editing}
          canEdit={isSuperuser}
          busy={save.isPending || remove.isPending}
          error={save.error ?? remove.error}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSave={(values, id) => save.mutate({ id, values })}
          onDelete={(id) => remove.mutate(id)}
        />
      ) : null}

      {save.isPending || remove.isPending ? (
        <p className="sr-only" role="status">
          <Loader2 className="size-4 animate-spin" /> {t("Saving…")}
        </p>
      ) : null}
    </div>
  );
}
