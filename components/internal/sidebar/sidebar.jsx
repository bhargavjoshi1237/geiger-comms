"use client";

import React from "react";
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarRail,
  useSidebar,
} from "@geiger/ui";
import { PanelLeft } from "lucide-react";
import { SidebarOption } from "./sidebar_option";
import { useMentionBadge } from "./use_mention_badge";
import { useVisibleNav } from "@/lib/hooks/use-visible-nav";
import { Button } from "@geiger/ui";

function MobileSidebarHeader() {
  const { isMobile, toggleSidebar } = useSidebar();

  if (!isMobile) {
    return null;
  }

  return (
    <SidebarHeader className="p-0 border-b border-sidebar-border">
      <div className="flex items-center justify-between px-4 h-14">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded flex items-center justify-center shrink-0">
            <img
              src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/logo1.svg`}
              alt=""
              className="w-5 h-5"
              onError={(e) => {
                e.currentTarget.style.display = "none";
                e.currentTarget.parentElement.innerHTML =
                  '<div class="w-2 h-2 bg-foreground rounded-full"></div>';
              }}
            />
          </div>
          <span className="text-foreground font-semibold text-sm">Comms</span>
        </div>
      </div>
    </SidebarHeader>
  );
}

export function AppSidebar({
  activeTab = "Overview",
  onTabChange = () => {},
}) {
  const { toggleSidebar, setOpenMobile } = useSidebar();

  // The frame stays mounted between tabs, so the phone menu has to be closed here.
  const openTab = (title) => {
    setOpenMobile(false);
    onTabChange(title);
  };
  const [expandedItems, setExpandedItems] = React.useState({});

  // Role-granted sections (via the RBAC provider), minus the ones this user
  // hid in Settings → Navigation.
  const visibleNav = useVisibleNav();

  // Live counts shown on nested destinations, keyed by sub-item title.
  const unreadMentions = useMentionBadge();
  const subBadges = React.useMemo(
    () => (unreadMentions > 0 ? { Mentions: unreadMentions > 99 ? "99+" : String(unreadMentions) } : {}),
    [unreadMentions],
  );

  const toggleExpand = (title) => {
    setExpandedItems((prev) => ({
      ...prev,
      [title]: !prev[title],
    }));
  };

  return (
    <Sidebar
      collapsible="icon"
      className="bg-sidebar border-r border-sidebar-border text-sidebar-foreground"
    >
      <MobileSidebarHeader />
      <SidebarContent className="py-1 space-y-2 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleNav.map((item) => (
                <SidebarOption
                  key={item.title}
                  title={item.title}
                  icon={item.icon}
                  isActive={activeTab === item.title}
                  badge={item.badge}
                  subBadges={subBadges}
                  subItems={item.subItems || null}
                  isExpanded={
                    expandedItems[item.title] !== undefined
                      ? expandedItems[item.title]
                      : !!item.subItems?.some((sub) => sub.title === activeTab)
                  }
                  onToggle={() => toggleExpand(item.title)}
                  activeSubTab={activeTab}
                  onClick={(subTitle) =>
                    openTab(
                      typeof subTitle === "string" ? subTitle : item.title,
                    )
                  }
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-2 border-t border-sidebar-border mt-auto">
        <Button
          type="button"
          variant="ghost"
          onClick={toggleSidebar}
          className="flex items-center gap-3 p-2 w-full rounded-lg hover:bg-sidebar-accent transition-all text-sidebar-foreground hover:text-foreground group-data-[collapsible=icon]:justify-center"
        >
          <PanelLeft className="w-5 h-5 shrink-0" />
        </Button>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
