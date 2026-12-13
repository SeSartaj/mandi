import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppDialog } from "@/components/public/AppDialog";
import { Button } from "@/components/ui/button";

const groups: [string, string][] = [
  ["Mandi administrators", "Manage employees, registry records, checklist publishing, and submission review."],
  ["Mandi registry officers", "View and edit establishment records and their registry links. They can also view checklists and submissions."],
  ["Mandi inspectors", "View establishment, checklist, and submission information. This group does not grant checklist publishing or submission review."],
  ["Mandi inspection reviewers", "View inspection information and review or correct submitted answers."],
  ["Mandi viewers", "Read-only access to establishment, checklist, and submission information."],
  ["Mandi integration operators", "View inspection information and external system status, and publish checklists."],
];

export function PermissionGroupsHelp() {
  const { t } = useTranslation();

  return (
    <AppDialog
      title={t("Permission group guide")}
      description={t("Groups control access to Mandi screens and actions. Select only the access an employee needs.")}
      size="lg"
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t("About permission groups")}
          title={t("About permission groups")}
        >
          <CircleHelp className="size-4" />
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {groups.map(([name, description]) => (
            <section key={name} className="space-y-1 rounded-lg border p-3">
              <h3 className="font-medium">{t(name)}</h3>
              <p className="text-muted-foreground text-sm">{t(description)}</p>
            </section>
          ))}
        </div>
        <p className="rounded-lg bg-muted p-3 text-sm">
          {t("For staff who only collect data, leave permission groups unselected and issue ODK Collect access for their assigned checklists.")}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("Custom groups may have different permissions. An administrator can review them in Access management.")}
        </p>
      </div>
    </AppDialog>
  );
}
