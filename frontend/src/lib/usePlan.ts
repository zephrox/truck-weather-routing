import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import type { Corridor, Plan, RouteId, TripRequest } from "../types";
import { clock } from "./clock";
import { type Answer, Preparer } from "./prepare";
import type { TripDraft } from "./trips";

type Request = { kind: "trip"; trip: TripDraft } | { kind: "sample" };

const unexpected = () => new ApiError("server_error", "Something went wrong. Try again.");

/** Loads a plan, then its heatmap. A newer request always cancels the one before it. */
export function usePlan() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [corridor, setCorridor] = useState<Corridor | null>(null);
  const [selected, setSelected] = useState<RouteId | null>(null);
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState<TripDraft | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [heatmapError, setHeatmapError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const last = useRef<Request | null>(null);

  const [preparer] = useState(() => new Preparer());

  const showCorridor = useCallback(async (corridor: Promise<Corridor>, signal: AbortSignal) => {
    setHeatmapError(null);
    try {
      const result = await corridor;
      if (!signal.aborted) setCorridor(result);
    } catch (problem) {
      if (signal.aborted) return;
      setHeatmapError(problem instanceof ApiError ? problem.message : unexpected().message);
    }
  }, []);

  const send = useCallback(
    async (request: Request) => {
      running.current?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      running.current = controller;
      last.current = request;
      setLoading(true);
      setError(null);
      setHeatmapError(null);
      try {
        let answer: Answer | null = null;
        if (request.kind === "trip") {
          setRequested(request.trip);
          const { trip } = request;
          const [origin, destination] = await Promise.all([
            api.resolvePlace(trip.origin, "origin", signal),
            api.resolvePlace(trip.destination, "destination", signal),
          ]);
          if (signal.aborted) return;
          const complete = { ...trip, origin, destination };
          last.current = { kind: "trip", trip: complete };
          answer = preparer.take(complete, signal);
        }
        const result = await (answer?.plan ?? api.sample(signal));
        if (signal.aborted) return;
        clock.reset(result.slider_hours);
        setCorridor(null);
        setSelected(result.recommendation.route_id ?? result.recommendation.order[0]);
        setPlan(result);
        setLoading(false);
        await showCorridor(answer?.corridor ?? api.corridor(result.id, signal), signal);
      } catch (problem) {
        if (signal.aborted) return;
        setError(problem instanceof ApiError ? problem : unexpected());
        setLoading(false);
      }
    },
    [showCorridor, preparer],
  );

  useEffect(
    () => () => {
      running.current?.abort();
      preparer.cancel();
    },
    [preparer],
  );

  return {
    plan,
    corridor,
    selected,
    select: setSelected,
    loading,
    /** What the current or last trip was asked with, so the form can show it. */
    requested,
    error,
    heatmapError,
    /** Starts planning before Compare is pressed, unless this trip is already on screen. */
    prepare: useCallback(
      (trip: TripRequest) => {
        const shown = last.current?.kind === "trip" ? JSON.stringify(last.current.trip) : null;
        if (shown !== JSON.stringify(trip)) preparer.prepare(trip);
      },
      [preparer],
    ),
    compare: useCallback((trip: TripDraft) => send({ kind: "trip", trip }), [send]),
    loadSample: useCallback(() => send({ kind: "sample" }), [send]),
    retry: useCallback(() => {
      if (last.current) send(last.current);
    }, [send]),
  };
}
