import { MoreVertical } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ActionsMenuItems, type ActionsMenuItem } from "@/components/public/ActionsMenu";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type PageHeaderProps = {
  /** Icon tile shown before the title. */
  icon?: ReactNode;
  title: ReactNode;
  /** Small status badge rendered next to the title. */
  badge?: ReactNode;
  description?: ReactNode;
  /** One or two primary buttons for the header. */
  actions?: ReactNode;
  /** Commands collected in the vertical-dot menu. */
  menuItems?: ActionsMenuItem[];
  /** Custom menu content rendered before `menuItems`. */
  menu?: ReactNode;
  menuLabel?: string;
  className?: string;
};

/** Page banner shared by list and detail pages. */
export default function PageHeader({
  icon,
  title,
  badge,
  description,
  actions,
  menuItems,
  menu,
  menuLabel,
  className,
}: PageHeaderProps) {
  const { t } = useTranslation();
  const label = menuLabel ?? t("Actions");
  const hasMenu = Boolean(menu) || Boolean(menuItems?.length);

  return (
    <header className={cn("bg-card rounded-xl border p-3 shadow-xs sm:p-4", className)}>
      <div className="flex items-start gap-3 sm:items-center">
        {icon && (
          <span className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg sm:size-11 [&>svg]:size-5">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
            <h1 className="min-w-0 grow text-lg font-semibold tracking-tight break-words sm:text-2xl">
              {title}
            </h1>
            {badge}
            {(actions || hasMenu) && (
              <div className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
                {hasMenu && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="shrink-0 print:hidden"
                        aria-label={label}
                        title={label}
                      >
                        <MoreVertical aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-48">
                      {menu}
                      {menuItems ? <ActionsMenuItems items={menuItems} /> : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {actions}
              </div>
            )}
          </div>
          {description && (
            <div className="text-muted-foreground text-xs sm:text-sm">{description}</div>
          )}
        </div>
      </div>
    </header>
  );
}
