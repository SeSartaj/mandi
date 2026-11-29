import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/dashboardLayout/sidebar/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { GlobalBreadcrumb } from "@/components/ui/custom/GlobalBreadcrumb";
import { PageBoundary } from "@/components/public/PageBoundary";
import { AppLoader } from "@/components/public/AppLoader";
import { useLocale } from "@/i18n/useTranslations";
import { isLTR } from "@/config/languages";

export default function DashboardLayout() {
  const locale = useLocale();
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isMapPage = pathname === "/map";
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = pathname.split("/")[1];
    const titles: Record<string, string> = {
      map: "Establishment map",
      establishments: "Establishments",
      "external-systems": "External systems",
      checklists: "Checklists",
      submissions: "Submissions",
      employees: "Employees",
    };
    document.title = `${t(titles[section] ?? (section ? "Page not found." : "Overview"))} · Mandi`;
  }, [pathname, t]);

  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <SidebarProvider dir={isLTR(locale) ? "ltr" : "rtl"}>
      <a href="#main-content" className="skip-link">
        {t("Skip to content")}
      </a>
      <AppSidebar side={isLTR(locale) ? "left" : "right"} />
      <SidebarInset className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden">
        <main
          id="main-content"
          ref={main}
          tabIndex={-1}
          className={
            isMapPage
              ? "bg-background min-h-0 min-w-0 flex-1 overflow-hidden focus:outline-none"
              : "bg-background m-2 min-h-0 flex-1 overflow-auto rounded-md focus:outline-none"
          }
        >
          <div
            className={
              isMapPage
                ? "h-full min-h-0 w-full"
                : "mx-auto w-full max-w-400 p-3 pt-1 sm:p-5 sm:pt-2 lg:p-6 lg:pt-2"
            }
          >
            {!isMapPage && (
              <div className="-mx-3 mb-2 flex min-h-8 items-center gap-2 px-3 text-xs sm:-mx-5 sm:px-5 lg:-mx-6 lg:px-6">
                <SidebarTrigger className="size-7 shrink-0 md:hidden" />
                <GlobalBreadcrumb />
              </div>
            )}
            <div className={isMapPage ? "h-full min-h-0" : undefined}>
              <PageBoundary key={pathname}>
                <Suspense fallback={<AppLoader label={t("Loading…")} className="py-16" />}>
                  <Outlet />
                </Suspense>
              </PageBoundary>
            </div>
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
