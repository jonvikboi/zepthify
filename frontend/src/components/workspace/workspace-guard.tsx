"use client";

import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/hooks/use-auth";
import type { UserRead } from "@/types/api";

interface WorkspaceGuardProps {
  children: (user: UserRead) => ReactNode;
}

/**
 * Protects private workspace routes (/projects, /editor/[projectId]).
 * Verifies HttpOnly server session via /api/v1/auth/me before rendering private UI.
 */
export function WorkspaceGuard({ children }: WorkspaceGuardProps) {
  const router = useRouter();
  const { data: session, isLoading, isError, error, refetch } = useAuthSession();

  useEffect(() => {
    if (!isLoading && !isError && !session?.user) {
      const currentPath =
        typeof window !== "undefined" ? window.location.pathname : "/projects";
      const nextParam = encodeURIComponent(currentPath || "/projects");
      router.replace(`/login?next=${nextParam}`);
    }
  }, [isLoading, isError, session, router]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-z-bg text-z-text-secondary">
        <Loader2 className="h-5 w-5 animate-spin text-z-accent" aria-hidden="true" />
        <p className="font-mono text-xs uppercase tracking-[0.12em]">
          Verifying Workspace Session...
        </p>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-z-bg px-4">
        <div className="w-full max-w-md rounded-lg border border-z-error/40 bg-z-surface p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-z-error" aria-hidden="true" />
          <h1 className="mt-3 font-display text-lg font-medium text-z-text-primary">
            Unable to connect to local backend
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-z-text-secondary">
            {error instanceof Error
              ? error.message
              : "Ensure the Zepthify FastAPI server is running on port 8000."}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Connection
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => router.replace("/login")}
            >
              Go to Sign In
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-z-bg font-mono text-xs uppercase tracking-[0.12em] text-z-text-secondary">
        Redirecting to sign in...
      </div>
    );
  }

  return <>{children(session.user)}</>;
}
