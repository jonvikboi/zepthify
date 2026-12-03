import type { HealthResponse } from "@/types/api";

const API_V1_URL =
  process.env.NEXT_PUBLIC_API_V1_URL ?? "http://127.0.0.1:8000/api/v1";

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_V1_URL}/health`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }

  return (await response.json()) as HealthResponse;
}
