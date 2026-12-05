"use client";

import Link from "next/link";
import {
  Clock,
  Download,
  FolderKanban,
  LogOut,
  Plus,
  Settings,
  Star,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { useLogout } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import type { UserRead } from "@/types/api";

export type WorkspaceSection =
  | "projects"
  | "recent"
  | "favourites"
  | "exports"
  | "settings";

const SIDEBAR_ITEMS: readonly {
  id: WorkspaceSection;
  label: string;
  icon: typeof FolderKanban;
}[] = [
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "recent", label: "Recent", icon: Clock },
  { id: "favourites", label: "Favourites", icon: Star },
  { id: "exports", label: "Exports", icon: Download },
  { id: "settings", label: "Settings", icon: Settings },
];

interface WorkspaceSidebarProps {
  user: UserRead;
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  onCreateClick: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function WorkspaceSidebar({
  user,
  activeSection,
  onSelectSection,
  onCreateClick,
  mobileOpen,
  onCloseMobile,
}: WorkspaceSidebarProps) {
  const logoutMutation = useLogout();

  const initials = user.display_name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-z-surface">
      <div className="flex flex-col">
        {/* Top Brand Row */}
        <div className="flex h-16 items-center justify-between border-b border-z-border px-5">
          <Link
            href="/"
            aria-label="Zepthify home"
            className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent"
          >
            <BrandMark />
          </Link>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={onCloseMobile}
            aria-label="Close workspace navigation"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Primary Quick Create */}
        <div className="p-4">
          <Button
            variant="primary"
            size="default"
            onClick={() => {
              onCloseMobile();
              onCreateClick();
            }}
            className="w-full justify-center"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Project
          </Button>
        </div>

        {/* Navigation Links */}
        <nav
          aria-label="Workspace sections"
          className="flex flex-col gap-1 px-3"
        >
          <p className="px-2.5 pb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-z-text-muted">
            Workspace
          </p>
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer",
                  isActive
                    ? "bg-z-elevated text-z-text-primary border border-z-border-strong"
                    : "border border-transparent text-z-text-secondary hover:bg-z-elevated/60 hover:text-z-text-primary"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive ? "text-z-accent" : "text-z-text-muted"
                  )}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Authenticated Account Footer */}
      <div className="border-t border-z-border p-4">
        <div className="flex items-center gap-3 rounded-md border border-z-border bg-z-bg p-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-z-border-strong bg-z-elevated font-mono text-xs font-medium text-z-accent">
            {initials || "Z"}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-z-text-primary">
              {user.display_name}
            </p>
            <p className="truncate font-mono text-[10px] text-z-text-muted">
              {user.email}
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={logoutMutation.isPending}
          onClick={() => logoutMutation.mutate()}
          className="mt-2 w-full justify-start text-z-text-secondary hover:text-z-text-primary"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          {logoutMutation.isPending ? "Signing Out..." : "Sign Out"}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      {/* Persistent Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-z-border lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
        >
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-z-bg/80"
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-64 border-r border-z-border shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      ) : null}
    </>
  );
}
