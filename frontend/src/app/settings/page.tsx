"use client";

import { Menu, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsView } from "@/components/workspace/settings-view";
import { WorkspaceGuard } from "@/components/workspace/workspace-guard";
import {
  WorkspaceSidebar,
  type WorkspaceSection,
} from "@/components/workspace/workspace-sidebar";
import type { UserRead } from "@/types/api";

function SettingsPageContent({ user }: { user: UserRead }) {
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelectSection = (section: WorkspaceSection) => {
    if (section === "settings") return;
    if (section === "exports") {
      router.push("/exports");
      return;
    }
    if (section === "projects") {
      router.push("/projects");
      return;
    }
    router.push(`/projects?section=${section}`);
  };

  return (
    <div className="flex min-h-screen bg-z-bg text-z-text-primary">
      <WorkspaceSidebar
        user={user}
        activeSection="settings"
        onSelectSection={handleSelectSection}
        onCreateClick={() => router.push("/projects?new=image")}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-z-border bg-z-surface/95 px-4 lg:hidden">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open workspace navigation"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="font-display text-sm font-semibold text-z-text-primary">
              Settings
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => router.push("/projects?new=image")}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New
          </Button>
        </header>

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
          <SettingsView user={user} />
        </main>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <WorkspaceGuard>
      {(user) => <SettingsPageContent user={user} />}
    </WorkspaceGuard>
  );
}
