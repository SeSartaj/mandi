"use client";
import * as React from "react";
import { motion } from "motion/react";
import { NavMain } from "@/components/dashboardLayout/sidebar/nav-main";
import { NavUser } from "@/components/dashboardLayout/sidebar/nav-user";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { AfdaLogo } from "./AfdaLogo";
import { ThemeToggle } from "@/components/ui/custom/ThemeToggle";
import LanguageSwitcher from "@/components/translation/LanguageSwitcher";
import CalendarFormatSelector from "@/components/ui/custom/CalendarFormatSelector";
import WorkspaceHelp from "@/components/dashboardLayout/WorkspaceHelp";

export function AppSidebar({ side, ...props }: React.ComponentProps<typeof Sidebar>) {
  const { state } = useSidebar();

  return (
    <Sidebar
      side={side ?? "left"}
      collapsible="icon"
      className="bg-card overflow-hidden"
      {...props}
    >
      <SidebarHeader className="group/sidebar-header relative flex-row items-center justify-between group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:justify-center">
        <div className="flex min-w-0 flex-1 items-center group-data-[collapsible=icon]:w-full group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:group-hover/sidebar-header:invisible">
          <AfdaLogo />
        </div>
        <SidebarTrigger className="shrink-0 group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:group-hover/sidebar-header:visible group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:left-1/2 group-data-[collapsible=icon]:top-2 group-data-[collapsible=icon]:-translate-x-1/2" />
      </SidebarHeader>
      <SidebarContent className="bg-card">
        <NavMain />
        <motion.div
          layout
          transition={{ layout: { type: "spring", stiffness: 420, damping: 36 } }}
          className={`mt-auto flex w-full items-center justify-center border-t border-sidebar-border p-2 ${
            state === "collapsed" ? "flex-col gap-1" : "flex-row gap-2"
          }`}
        >
          <motion.div layout="position"><LanguageSwitcher /></motion.div>
          <motion.div layout="position"><ThemeToggle /></motion.div>
          <motion.div layout="position"><CalendarFormatSelector /></motion.div>
          <motion.div layout="position"><WorkspaceHelp /></motion.div>
        </motion.div>
      </SidebarContent>
      <SidebarFooter className="w-full">
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
