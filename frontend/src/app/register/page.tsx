"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { AuthSplitShell } from "@/components/auth/auth-split-shell";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/hooks/use-auth";
import { ApiClientError, registerAccount } from "@/lib/api/client";

function RegisterFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { data: session, isLoading: sessionLoading } = useAuthSession();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionLoading && session?.user) {
      router.replace("/projects");
    }
  }, [session, sessionLoading, router]);

  const registerMutation = useMutation({
    mutationFn: registerAccount,
    onSuccess: (data) => {
      queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, data);
      router.replace("/projects");
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length < 2) {
      setValidationError("Display name must be at least 2 characters.");
      return;
    }
    if (!trimmedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      setValidationError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setValidationError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setValidationError("Passwords do not match.");
      return;
    }

    registerMutation.mutate({
      display_name: trimmedName,
      email: trimmedEmail,
      password,
    });
  };

  const activeError =
    validationError ??
    (registerMutation.error instanceof ApiClientError
      ? registerMutation.error.message
      : registerMutation.error
        ? "Account creation failed. Please try again."
        : null);

  return (
    <AuthSplitShell
      eyebrow="02 / LOCAL ACCOUNT SETUP"
      title="Create your studio."
      subtitle="Set up a local Zepthify account secured with Argon2id hashing and server-managed HttpOnly sessions."
      artworkSrc="/demo/gallery-sculpture-depth.jpg"
      artworkAlt="Grayscale depth map of a sculpted bust and architectural monoliths"
      artworkLabel="SURFACE RELIEF PLATE · DEMO PLACEHOLDER"
      artworkCaption="Zero external telemetry, zero paid cloud APIs—your projects and depth maps remain strictly yours."
      footerPrompt="Already have an account?"
      footerLinkLabel="Sign in"
      footerLinkHref="/login"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {activeError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-z-error/40 bg-z-error/10 px-3.5 py-3 text-xs leading-relaxed text-z-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="register-name"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Name
          </label>
          <input
            id="register-name"
            name="display_name"
            type="text"
            autoComplete="name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Elena Vance"
            className="h-11 w-full rounded-md border border-z-border bg-z-surface px-3.5 text-sm text-z-text-primary placeholder:text-z-text-muted transition-colors focus:border-z-accent focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="register-email"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Email
          </label>
          <input
            id="register-email"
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

        <div className="space-y-1.5">
          <label
            htmlFor="register-password"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="register-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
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

        <div className="space-y-1.5">
          <label
            htmlFor="register-confirm"
            className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
          >
            Confirm Password
          </label>
          <div className="relative">
            <input
              id="register-confirm"
              name="confirm_password"
              type={showConfirm ? "text" : "password"}
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat password"
              className="h-11 w-full rounded-md border border-z-border bg-z-surface pl-3.5 pr-11 text-sm text-z-text-primary placeholder:text-z-text-muted transition-colors focus:border-z-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((prev) => !prev)}
              aria-label={showConfirm ? "Hide confirmation password" : "Show confirmation password"}
              aria-pressed={showConfirm}
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              {showConfirm ? (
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
          disabled={registerMutation.isPending}
          className="mt-2 w-full"
        >
          {registerMutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Creating Account...
            </>
          ) : (
            "Create Account"
          )}
        </Button>
      </form>
    </AuthSplitShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-z-bg" />}>
      <RegisterFormContent />
    </Suspense>
  );
}
