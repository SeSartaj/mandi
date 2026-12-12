import { useEffect, useState } from "react";
import { useRegistryCatalog } from "@/features/establishments/registry";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
// Copied AFDA CMS navigation; bound to Mandi routes and permissions.
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Building2,
  ChevronDown,
  ClipboardCheck,
  FileSpreadsheet,
  LayoutDashboard,
  Map as MapIcon,
  Plug,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useTranslations";
import { isLTR } from "@/config/languages";
import { Can } from "@/components/Can";
import { establishmentKindPluralLabel } from "@/features/shared/labels";
const items = [
  [
    "/unmatched",
    "Unmatched submissions",
    ClipboardCheck,
    "integrations.review_collectionsubmission",
  ],
  ["/operations", "Operating status", Plug, "inspections.deploy_checklist"],
  ["/", "Overview", LayoutDashboard, "establishments.view_establishment"],
  ["/map", "Establishment map", MapIcon, "establishments.view_establishment"],
  ["/establishments", "Establishments", Building2, "establishments.view_establishment"],
  ["/external-systems", "External systems", Plug, "establishments.view_externalsystem"],
  ["/submissions", "Submissions", ClipboardCheck, "integrations.view_collectionsubmission"],
  ["/checklists", "Checklists", FileSpreadsheet, "inspections.view_checklist"],
  ["/employees", "Employees", Users, "accounts.view_user"],
  ["/access", "Roles and permissions", ShieldCheck, "auth.view_group"],
] as const;
export function NavMain() {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const catalog = useRegistryCatalog();
  const locale = useLocale();
  const selectedKind = new URLSearchParams(search).get("kind");
  const { setOpenMobile, state, isMobile } = useSidebar();
  const isCollapsed = state === "collapsed" && !isMobile;
  const [establishmentsOpen, setEstablishmentsOpen] = useState(() =>
    pathname.startsWith("/establishments"),
  );
  const [establishmentMenuOpen, setEstablishmentMenuOpen] = useState(false);
  const establishmentActive = pathname.startsWith("/establishments");

  useEffect(() => {
    if (pathname.startsWith("/establishments")) setEstablishmentsOpen(true);
  }, [pathname]);

  const establishmentTypes = (
    <SidebarMenuSub>
      {(catalog.data?.types ?? []).map((type) => (
        <SidebarMenuSubItem key={type.code}>
          <SidebarMenuSubButton
            asChild
            isActive={pathname === "/establishments" && selectedKind === type.code}
          >
            <Link
              to={`/establishments?kind=${encodeURIComponent(type.code)}`}
              onClick={() => setOpenMobile(false)}
              aria-current={
                pathname === "/establishments" && selectedKind === type.code ? "page" : undefined
              }
            >
              {t(establishmentKindPluralLabel(type.code, type.name))}
            </Link>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      ))}
    </SidebarMenuSub>
  );

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t("Workspace")}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map(([url, title, Icon, permission]) => (
          <Can key={url} permission={permission}>
            {url === "/establishments" ? (
              isCollapsed ? (
                <SidebarMenuItem>
                  <Popover open={establishmentMenuOpen} onOpenChange={setEstablishmentMenuOpen}>
                    <PopoverTrigger asChild>
                      <SidebarMenuButton tooltip={t(title)} isActive={establishmentActive}>
                        <Icon />
                        <span>{t(title)}</span>
                      </SidebarMenuButton>
                    </PopoverTrigger>
                    <PopoverContent
                      side={isLTR(locale) ? "right" : "left"}
                      align="start"
                      sideOffset={8}
                      dir={isLTR(locale) ? "ltr" : "rtl"}
                      className="p-2"
                    >
                      <Link
                        to={url}
                        onClick={() => {
                          setEstablishmentMenuOpen(false);
                          setOpenMobile(false);
                        }}
                        className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground mb-1 block rounded-md px-2 py-1.5 text-start text-sm font-semibold transition-colors"
                      >
                        {t(title)}
                      </Link>
                      <div className="flex flex-col gap-1">
                        {(catalog.data?.types ?? []).map((type) => {
                          const active =
                            pathname === "/establishments" && selectedKind === type.code;
                          return (
                            <Link
                              key={type.code}
                              to={`/establishments?kind=${encodeURIComponent(type.code)}`}
                              onClick={() => {
                                setEstablishmentMenuOpen(false);
                                setOpenMobile(false);
                              }}
                              aria-current={active ? "page" : undefined}
                              className={`hover:bg-sidebar-accent hover:text-sidebar-accent-foreground rounded-md px-2 py-1.5 text-start text-sm transition-colors ${
                                active
                                  ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                                  : ""
                              }`}
                            >
                              {t(establishmentKindPluralLabel(type.code, type.name))}
                            </Link>
                          );
                        })}
                      </div>
                    </PopoverContent>
                  </Popover>
                </SidebarMenuItem>
              ) : (
                <Collapsible open={establishmentsOpen} onOpenChange={setEstablishmentsOpen} asChild>
                  <SidebarMenuItem>
                    <div
                      className={`hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-within:bg-sidebar-accent flex w-full items-center rounded-md transition-colors ${
                        establishmentActive
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : ""
                      }`}
                    >
                      <SidebarMenuButton
                        asChild
                        tooltip={t(title)}
                        isActive={establishmentActive}
                        className="min-w-0 flex-1 rounded-none bg-transparent hover:bg-transparent hover:text-inherit data-[active=true]:bg-transparent data-[active=true]:text-inherit"
                      >
                        <Link
                          aria-current={establishmentActive ? "page" : undefined}
                          to={url}
                          onClick={() => {
                            setEstablishmentsOpen(true);
                            setOpenMobile(false);
                          }}
                        >
                          <Icon />
                          <span>{t(title)}</span>
                        </Link>
                      </SidebarMenuButton>
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          aria-label={t(title)}
                          aria-expanded={establishmentsOpen}
                          className="flex size-8 shrink-0 items-center justify-center rounded-none bg-transparent transition-colors hover:bg-transparent"
                        >
                          <ChevronDown
                            className={`size-4 transition-transform duration-200 ${establishmentsOpen ? "rotate-180" : ""}`}
                          />
                        </button>
                      </CollapsibleTrigger>
                    </div>
                    <CollapsibleContent>{establishmentTypes}</CollapsibleContent>
                  </SidebarMenuItem>
                </Collapsible>
              )
            ) : (
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  tooltip={t(title)}
                  isActive={pathname === url || (url !== "/" && pathname.startsWith(url + "/"))}
                >
                  <Link
                    aria-current={
                      pathname === url || (url !== "/" && pathname.startsWith(url + "/"))
                        ? "page"
                        : undefined
                    }
                    to={url}
                    onClick={() => setOpenMobile(false)}
                  >
                    <Icon />
                    <span>{t(title)}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </Can>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
