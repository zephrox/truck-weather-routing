import type { Corridor, Place, Plan, TripRequest } from "./types";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly field: string | null = null,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/api${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "offline",
      "The server could not be reached. Check your connection, then try again.",
    );
  }
  if (response.ok) return response.json();

  const body = await response.json().catch(() => null);
  const detail = body?.error;
  throw new ApiError(
    detail?.code ?? "server_error",
    detail?.message ?? "Something went wrong on the server. Try again.",
    detail?.field ?? null,
  );
}

export const api = {
  wake: () => request<{ status: string }>("/health"),
  places: (query: string, signal: AbortSignal) =>
    request<{ places: Place[] }>(`/places?q=${encodeURIComponent(query)}`, { signal }).then(
      (body) => body.places,
    ),
  plan: (trip: TripRequest, signal: AbortSignal) =>
    request<Plan>("/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(trip),
      signal,
    }),
  sample: (signal: AbortSignal) => request<Plan>("/plans/sample", { signal }),
  corridor: (planId: string, signal: AbortSignal) =>
    request<Corridor>(`/plans/${planId}/corridor`, { signal }),
};
