"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { EditorWorkspace } from "@/components/editor/editor-workspace";
import { WorkspaceGuard } from "@/components/workspace/workspace-guard";

function EditorRouteInner() {
  const params = useParams<{ projectId: string }>();
  const projectId = typeof params.projectId === "string" ? params.projectId : "";

  return <EditorWorkspace projectId={projectId} />;
}

export default function ProjectEditorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh w-screen items-center justify-center bg-z-bg font-mono text-xs uppercase tracking-[0.12em] text-z-text-secondary">
          Loading Studio Workspace...
        </div>
      }
    >
      <WorkspaceGuard>{() => <EditorRouteInner />}</WorkspaceGuard>
    </Suspense>
  );
}
