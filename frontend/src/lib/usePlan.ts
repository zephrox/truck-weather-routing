import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import type { Corridor, Plan, RouteId, TripRequest } from "../types";
import { clock } from "./clock";
import { Preparer } from "./prepare";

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
        const answer = request.kind === "trip" ? preparer.take(request.trip, signal) : null;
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
    compare: useCallback((trip: TripRequest) => send({ kind: "trip", trip }), [send]),
    loadSample: useCallback(() => send({ kind: "sample" }), [send]),
    retry: useCallback(() => {
      if (last.current) send(last.current);
    }, [send]),
  };
}
