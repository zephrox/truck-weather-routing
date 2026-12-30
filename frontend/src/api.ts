import { fetchWeather, type VisitorWeather, type WeatherRequest } from "./lib/visitorWeather";
import type { Corridor, Place, Plan, TripRequest } from "./types";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly field: string | null = null,
    readonly weatherRequest: WeatherRequest | null = null,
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
    body?.weather_request ?? null,
  );
}

const sendTrip = (trip: TripRequest, signal: AbortSignal, weather?: VisitorWeather) =>
  request<Plan>("/plans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...trip, weather }),
    signal,
  });

/** Plans a trip. If the server cannot reach the weather service, this browser does. */
async function planTrip(trip: TripRequest, signal: AbortSignal): Promise<Plan> {
  try {
    return await sendTrip(trip, signal);
  } catch (problem) {
    if (!(problem instanceof ApiError) || !problem.weatherRequest) throw problem;
    const weather = await fetchWeather(problem.weatherRequest, signal).catch(() => null);
    signal.throwIfAborted();
    // The server's own message explains it best when neither could be reached.
    if (!weather) throw problem;
    return sendTrip(trip, signal, weather);
  }
}

const findPlaces = (query: string, signal: AbortSignal) =>
  request<{ places: Place[] }>(`/places?q=${encodeURIComponent(query)}`, { signal }).then(
    (body) => body.places,
  );

/** The best match for an end of the trip that was typed but not picked from the list. */
async function resolvePlace(
  end: Place | string,
  field: "origin" | "destination",
  signal: AbortSignal,
): Promise<Place> {
  if (typeof end !== "string") return end;
  const [place] = await findPlaces(end, signal);
  if (place) return place;
  throw new ApiError("no_match", `No match for “${end}”. Add the state, or a full address.`, field);
}

export const api = {
  wake: () => request<{ status: string }>("/health"),
  places: findPlaces,
  resolvePlace,
  plan: planTrip,
  sample: (signal: AbortSignal) => request<Plan>("/plans/sample", { signal }),
  corridor: (planId: string, signal: AbortSignal) =>
    request<Corridor>(`/plans/${planId}/corridor`, { signal }),
};
