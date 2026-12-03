"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactLenis } from "lenis/react";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

export function AppProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  // Per DESIGN_SYSTEM.md & AGENTS.md: disable Lenis inside fixed-viewport /studio/* routes
  const isFixedStudioViewport = pathname?.startsWith("/studio");

  return (
    <QueryClientProvider client={queryClient}>
      {isFixedStudioViewport ? (
        children
      ) : (
        <ReactLenis root options={{ lerp: 0.12, duration: 1.05 }}>
          {children}
        </ReactLenis>
      )}
    </QueryClientProvider>
  );
}
