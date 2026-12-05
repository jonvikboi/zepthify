"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { AuthSplitShell } from "@/components/auth/auth-split-shell";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/hooks/use-auth";
import { ApiClientError, loginAccount } from "@/lib/api/client";

function getSafeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/projects";
  }
  return raw;
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { data: session, isLoading: sessionLoading } = useAuthSession();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const nextPath = getSafeNextPath(searchParams.get("next"));

  useEffect(() => {
    if (!sessionLoading && session?.user) {
      router.replace(nextPath);
    }
  }, [session, sessionLoading, router, nextPath]);

  const loginMutation = useMutation({
    mutationFn: loginAccount,
    onSuccess: (data) => {
      queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, data);
      router.replace(nextPath);
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      setValidationError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setValidationError("Enter your password.");
      return;
    }

    loginMutation.mutate({ email: trimmedEmail, password });
  };

  const activeError =
    validationError ??
    (loginMutation.error instanceof ApiClientError
      ? loginMutation.error.message
      : loginMutation.error
        ? "Sign in failed. Please try again."
        : null);

  return (
    <AuthSplitShell
      eyebrow="01 / WORKSPACE SIGN IN"
      title="Welcome back."
      subtitle="Sign in with your local Zepthify account to access your projects and depth workspaces."
      artworkSrc="/demo/hero-corridor-depth.jpg"
      artworkAlt="Grayscale depth map of a brutalist architectural colonnade"
      artworkLabel="GRAYSCALE DEPTH PLATE · DEMO PLACEHOLDER"
      artworkCaption="Every frame stored locally. Non-destructive 16-bit depth projects persisted on your workstation."
      footerPrompt="New to Zepthify?"
      footerLinkLabel="Create an account"
      footerLinkHref="/register"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {activeError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-z-error/40 bg-z-error/10 px-3.5 py-3 text-xs leading-relaxed text-z-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : null}

        <div className="space-y-2">
          <label
            htmlFor="login-email"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Email
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@studio.local"
            className="h-11 w-full rounded-md border border-z-border bg-z-surface px-3.5 text-sm text-z-text-primary placeholder:text-z-text-muted transition-colors focus:border-z-accent focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <label
            htmlFor="login-password"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="h-11 w-full rounded-md border border-z-border bg-z-surface pl-3.5 pr-11 text-sm text-z-text-primary placeholder:text-z-text-muted transition-colors focus:border-z-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={loginMutation.isPending}
          className="w-full"
        >
          {loginMutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Signing In...
            </>
          ) : (
            "Sign In"
          )}
        </Button>
      </form>
    </AuthSplitShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-z-bg font-mono text-xs uppercase tracking-[0.12em] text-z-text-secondary">
          Loading workspace authentication...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
