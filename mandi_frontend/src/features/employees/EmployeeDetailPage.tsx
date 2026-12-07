import { useMemo, useState, type ReactNode } from "react";
import { CalendarDays, KeyRound, ShieldCheck, UserRound, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { Can } from "@/components/Can";
import { PageSection } from "@/components/PageSection";
import { EditButton } from "@/components/public/ActionButton";
import { AppErrorState } from "@/components/public/AppErrorState";
import { AppLoader } from "@/components/public/AppLoader";
import { SystemDateTime } from "@/components/public/SystemDateTime";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CollectAccessSection } from "@/features/employees/CollectAccessSection";
import { EmployeeEditDialog } from "@/features/employees/EmployeeEditDialog";
import { projectNameMap } from "@/features/employees/projects";
import { useApiQuery } from "@/features/shared/api";
import type { Checklist, CollectionProjectDirectory, EmployeeDetail } from "@/lib/api";
import { errorMessage } from "@/lib/api";

function Stat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  icon: typeof UserRound;
}) {
  return (
    <Card className="border-border/70 bg-card min-w-0 gap-3 p-5 shadow-sm">
      <div className="text-muted-foreground flex items-center justify-between gap-2 text-sm">
        <span>{label}</span>
        <Icon size={20} />
      </div>
      <strong className="text-xl font-semibold break-words">{value}</strong>
    </Card>
  );
}

export default function EmployeeDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [editing, setEditing] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  const employee = useApiQuery<EmployeeDetail>(["employee", String(id)], `/employees/${id}/`);
  const accessOptions = useApiQuery<{
    provinces: { id: number; name: string; name_local: string }[];
    types: { code: string; name: string }[];
  }>(["access-options"], "/access-options/");
  const checklists = useApiQuery<Checklist[]>(["checklists"], "/checklists/");
  const projectDirectory = useApiQuery<CollectionProjectDirectory>(
    ["collection-projects"],
    "/collection/projects/",
  );
  const projectNames = useMemo(
    () => projectNameMap(projectDirectory.data),
    [projectDirectory.data],
  );

  if (employee.isPending) return <AppLoader label={t("Loading…")} className="py-16" />;
  if (employee.error) {
    return (
      <AppErrorState message={errorMessage(employee.error)} onRetry={() => employee.refetch()} />
    );
  }

  const data = employee.data!;
  const displayName = data.display_name || data.email;
  const checklistScope = data.restrict_checklist_access
    ? t("{{count}} checklists", { count: data.allowed_checklists_info.length })
    : t("All checklists");

  return (
    <div className="space-y-6">
      <PageSection
        className="!py-0"
        headerClassName="py-4"
        contentClassName="hidden"
        showDivider={false}
        headingLevel={1}
        title={
          <span className="flex items-center gap-2">
            <UserRound className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{displayName}</span>
          </span>
        }
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {data.display_name && <span dir="ltr">{data.email}</span>}
            {data.position ? <span>· {data.position}</span> : null}
            <Badge variant={data.is_active ? "default" : "secondary"}>
              {t(data.is_active ? "Active" : "Inactive")}
            </Badge>
          </span>
        }
        actions={
          <Can permission="accounts.change_user">
            <EditButton
              variant="secondary"
              label={t("Edit employee")}
              onClick={() => setEditing(true)}
            />
          </Can>
        }
      />

      <div className="stats-grid">
        <Stat label={t("Full name")} value={displayName} icon={UserRound} />
        <Stat
          label={t("Status")}
          value={t(data.is_active ? "Active" : "Inactive")}
          icon={UserRound}
        />
        <Stat
          label={t("Permission groups")}
          value={String(data.groups_info.length)}
          icon={ShieldCheck}
        />
        <Stat
          label={t("Establishment access")}
          value={
            data.restrict_province_access
              ? t("{{count}} provinces", { count: data.allowed_provinces.length })
              : t("All provinces")
          }
          icon={MapPin}
        />
        <Stat label={t("Checklist access")} value={checklistScope} icon={KeyRound} />
        <Stat
          label={t("Joined")}
          value={<SystemDateTime value={data.date_joined} />}
          icon={CalendarDays}
        />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">{t("Overview")}</TabsTrigger>
          <Can permission="accounts.change_user">
            <TabsTrigger value="collect">{t("ODK Collect access")}</TabsTrigger>
          </Can>
        </TabsList>
        <TabsContent value="overview">
          <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
            <PageSection title={t("Establishment access")}>
              <p className="font-medium">
                {data.restrict_province_access
                  ? t("{{count}} provinces", { count: data.allowed_provinces.length })
                  : t("All provinces")}
              </p>
              {(data.restrict_province_access || data.restrict_establishment_type_access) && (
                <div className="mt-3 space-y-3 text-sm">
                  {accessOptions.error ? (
                    <AppErrorState
                      message={errorMessage(accessOptions.error)}
                      onRetry={() => accessOptions.refetch()}
                    />
                  ) : (
                    <>
                      {data.restrict_province_access && (
                        <div className="flex flex-wrap gap-2">
                          {accessOptions.data?.provinces
                            .filter((p) => data.allowed_provinces.includes(p.id))
                            .map((p) => (
                              <Badge key={p.id} variant="secondary">
                                {p.name_local || p.name}
                              </Badge>
                            ))}
                        </div>
                      )}
                      <p className="text-muted-foreground">
                        {data.restrict_establishment_type_access
                          ? data.allowed_establishment_types.length
                            ? accessOptions.data?.types
                                .filter((item) =>
                                  data.allowed_establishment_types.includes(item.code),
                                )
                                .map((item) => t(item.name))
                                .join(", ")
                            : t("No establishment types allowed")
                          : t("All establishment types")}
                      </p>
                    </>
                  )}
                </div>
              )}
            </PageSection>
            <PageSection title={t("Permission groups")}>
              {data.groups_info.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("No permission groups assigned.")}
                </p>
              ) : (
                <div className="space-y-3">
                  {data.groups_info.map((group) => (
                    <article key={group.id} className="rounded-lg border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-medium">{t(group.name)}</h3>
                        <Badge variant="secondary">
                          {t("{{count}} permissions", { count: group.permissions.length })}
                        </Badge>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </PageSection>

            <PageSection title={t("Checklist access")}>
              {!data.restrict_checklist_access ? (
                <p className="font-medium">{t("All checklists")}</p>
              ) : data.allowed_checklists_info.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("No checklists allowed.")}</p>
              ) : (
                <div className="space-y-2">
                  {data.allowed_checklists_info.map((checklist) => (
                    <div
                      key={checklist.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
                    >
                      <span className="font-medium">{checklist.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </PageSection>
          </div>
        </TabsContent>
        <Can permission="accounts.change_user">
          <TabsContent value="collect" forceMount hidden={activeTab !== "collect"}>
            <CollectAccessSection
              employee={data}
              checklists={checklists.data ?? []}
              projectNames={projectNames}
              projectDirectory={projectDirectory.data}
            />
          </TabsContent>
        </Can>
      </Tabs>

      {editing ? (
        <EmployeeEditDialog
          key={data.id}
          employee={data}
          checklists={checklists.data ?? []}
          projectNames={projectNames}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}
