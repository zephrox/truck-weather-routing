import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import type { Corridor, Plan, RouteId, TripRequest } from "../types";
import { clock } from "./clock";

type Request = { kind: "trip"; trip: TripRequest } | { kind: "sample" };

const unexpected = () => new ApiError("server_error", "Something went wrong. Try again.");

/** Loads a plan, then its heatmap. A newer request always cancels the one before it. */
export function usePlan() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [corridor, setCorridor] = useState<Corridor | null>(null);
  const [selected, setSelected] = useState<RouteId | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [heatmapError, setHeatmapError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const last = useRef<Request | null>(null);

  const loadCorridor = useCallback(async (planId: string, signal: AbortSignal) => {
    setHeatmapError(null);
    try {
      const result = await api.corridor(planId, signal);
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
        const result = await (request.kind === "sample"
          ? api.sample(signal)
          : api.plan(request.trip, signal));
        if (signal.aborted) return;
        clock.reset(result.slider_hours);
        setCorridor(null);
        setSelected(result.recommendation.route_id ?? result.recommendation.order[0]);
        setPlan(result);
        setLoading(false);
        await loadCorridor(result.id, signal);
      } catch (problem) {
        if (signal.aborted) return;
        setError(problem instanceof ApiError ? problem : unexpected());
        setLoading(false);
      }
    },
    [loadCorridor],
  );

  useEffect(() => () => running.current?.abort(), []);

  return {
    plan,
    corridor,
    selected,
    select: setSelected,
    loading,
    error,
    heatmapError,
    compare: useCallback((trip: TripRequest) => send({ kind: "trip", trip }), [send]),
    loadSample: useCallback(() => send({ kind: "sample" }), [send]),
    retry: useCallback(() => {
      if (last.current) send(last.current);
    }, [send]),
  };
}
