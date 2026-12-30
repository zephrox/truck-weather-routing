import { TriangleAlert } from "lucide-react";
import type { ApiError } from "../api";
import { verdictFor } from "../lib/verdict";
import type { Plan } from "../types";

interface Props {
  plan: Plan | null;
  loading: boolean;
  serverAwake: boolean;
  error: ApiError | null;
  onRetry: () => void;
  onSample: () => void;
}

/** The answer. It also carries the first visit, the wait, and anything that went wrong. */
export function Verdict({ plan, loading, serverAwake, error, onRetry, onSample }: Props) {
  if (loading) {
    return (
      <section className="verdict" aria-busy="true">
        <h2>{serverAwake ? "Comparing routes" : "Starting the server"}</h2>
        <p role="status">
          {serverAwake
            ? "Finding three truck routes and reading the forecast for each arrival time."
            : "It sleeps when nobody is using it. This can take up to a minute."}
        </p>
        <div className="progress" aria-hidden />
      </section>
    );
  }
  if (error && !error.field) {
    return (
      <section className="verdict" role="alert">
        <h2>Routes not compared</h2>
        <p>{error.message}</p>
        <div className="verdict-actions">
          <button type="button" className="button primary" onClick={onRetry}>
            Try again
          </button>
          <button type="button" className="button quiet" onClick={onSample}>
            Sample storm
          </button>
        </div>
      </section>
    );
  }
  if (!plan) {
    return (
      <section className="verdict">
        <h2>Which route is safest for this load?</h2>
        <p>
          Enter a trip to compare three truck routes against the weather each will meet, hour by
          hour.
        </p>
        <div className="verdict-actions">
          <button type="button" className="button quiet" onClick={onSample}>
            See a sample storm
          </button>
        </div>
      </section>
    );
  }

  const { title, reason, detail } = verdictFor(plan);
  const stop = plan.recommendation.outcome !== "recommended";
  const best = plan.routes.find(({ id }) => id === plan.recommendation.route_id);
  return (
    <section className={stop ? "verdict verdict-stop" : "verdict"} aria-live="polite">
      <h2>
        {stop && <TriangleAlert size={26} strokeWidth={2.2} aria-hidden />}
        {title}
      </h2>
      <p className="verdict-reason">{reason}</p>
      {detail && <p>{detail}</p>}
      {best?.strong_gust_mph && <p>Gusts reach {best.strong_gust_mph} mph on this route.</p>}
    </section>
  );
}
