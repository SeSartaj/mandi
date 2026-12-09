import { CreateButton } from "@/components/public/ActionButton";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Can } from "@/components/Can";
import { Users } from "lucide-react";
import ListPage, { ListRowActions } from "@/components/public/ListPage";
import { AppDialog } from "@/components/public/AppDialog";
import { Badge } from "@/components/ui/badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { GroupManagement } from "@/features/employees/GroupManagement";
import { useSession } from "@/lib/session";
import EmployeeForm from "@/features/employees/EmployeeForm";
import { useApiQuery } from "@/features/shared/api";
import { pageCount } from "@/features/shared/labels";
import { useTablePageSize } from "@/hooks/useTablePageSize";
import type { Employee, Page } from "@/lib/api";

export default function EmployeesPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useTablePageSize();
  const [open, setOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const { user } = useSession();
  const data = useApiQuery<Page<Employee>>(["employees"], "/employees/", {
    page,
    page_size: pageSize,
  });

  const rows = data.data?.results ?? [];
  const count = data.data?.count ?? 0;
  const totalPages = pageCount(count, pageSize);
  const firstRowNumber = (page - 1) * pageSize + 1;

  return (
    <div>
      <ListPage
        title={t("Employees")}
        description={t("People who can sign in to Mandi and their inspection access.")}
        onRefresh={() => void data.refetch()}
        refreshing={data.isFetching}
        icon={<Users aria-hidden="true" />}
        actions={
          <Can permission="accounts.add_user">
            <CreateButton onClick={() => setOpen(true)} label={t("Add employee")} />
          </Can>
        }
        menu={
          user.is_superuser ? (
            <DropdownMenuItem onSelect={() => setGroupsOpen(true)}>
              {t("Manage permission groups")}
            </DropdownMenuItem>
          ) : undefined
        }
        head={
          <>
            <TableHead className="w-12">{t("#")}</TableHead>
            <TableHead>{t("Full name")}</TableHead>
            <TableHead>{t("Email")}</TableHead>
            <TableHead>{t("Position")}</TableHead>
            <TableHead>{t("Status")}</TableHead>
            <TableHead className="w-12 text-end">
              <span className="sr-only">{t("Actions")}</span>
            </TableHead>
          </>
        }
        colSpan={6}
        loading={data.isPending}
        error={data.error}
        onRetry={() => void data.refetch()}
        empty={rows.length === 0}
        emptyMessage={t("No records found.")}
        tableClassName="min-w-[720px]"
        pagination={{
          page,
          pageSize,
          totalPages,
          totalItems: count,
          onPageChange: setPage,
          onPageSizeChange: (size) => {
            setPageSize(size);
            setPage(1);
          },
        }}
      >
        {rows.map((employee, index) => (
          <TableRow key={employee.id} className="relative cursor-pointer">
            <TableCell className="text-muted-foreground tabular-nums">
              {firstRowNumber + index}
            </TableCell>
            <TableCell className="font-medium">
              <Link
                className="entity-link focus-visible:after:ring-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
                to={`/employees/${employee.id}`}
              >
                {employee.display_name || employee.email}
              </Link>
            </TableCell>
            <TableCell>{employee.email}</TableCell>
            <TableCell>{employee.position || "—"}</TableCell>
            <TableCell>
              <Badge variant={employee.is_active ? "default" : "secondary"}>
                {t(employee.is_active ? "Active" : "Inactive")}
              </Badge>
            </TableCell>
            <TableCell className="relative z-10 text-end">
              <ListRowActions label={t("Actions")}>
                <DropdownMenuItem asChild>
                  <Link to={`/employees/${employee.id}`}>{t("Open")}</Link>
                </DropdownMenuItem>
              </ListRowActions>
            </TableCell>
          </TableRow>
        ))}
      </ListPage>

      {groupsOpen && <GroupManagement onClose={() => setGroupsOpen(false)} />}
      <AppDialog
        open={open}
        onOpenChange={setOpen}
        title={t("Add employee")}
        size="md"
        contentClassName="max-h-[90vh] overflow-y-auto"
      >
        <EmployeeForm onClose={() => setOpen(false)} />
      </AppDialog>
    </div>
  );
}
