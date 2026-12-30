import { Pencil } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Notes } from "./components/Notes";
import { RouteList, RouteTable } from "./components/RouteTable";
import { ForecastControls, HourMarks, HourSlider, Legend } from "./components/Timeline";
import { TripForm } from "./components/TripForm";
import { Verdict } from "./components/Verdict";
import { cityOnly, dayAndTime, wallClock, whole } from "./lib/format";
import { DEFAULT_INTERVAL, DEFAULT_LOAD_LB, tomorrowMorning } from "./lib/trips";
import { PHONE, useMedia } from "./lib/useMedia";
import { usePlan } from "./lib/usePlan";
import { useServerWake } from "./lib/useServerWake";
import type { Plan } from "./types";

// The map library is most of the download, so the form does not wait for it.
const RouteMap = lazy(() => import("./components/RouteMap"));

export function App() {
  const phone = useMedia(PHONE);
  const server = useServerWake();
  const state = usePlan();
  const { plan, selected } = state;
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (plan) setEditing(false);
  }, [plan]);

  const route = plan?.routes.find(({ id }) => id === selected);
  const summarised = phone && plan !== null && !editing;
  return (
    <div className="app" data-ready={plan !== null}>
      <header className="app-header">
        <h1>Truck route weather planner</h1>
        {summarised && <TripSummary plan={plan} onEdit={() => setEditing(true)} />}
        <div hidden={summarised}>
          <TripForm
            plan={plan}
            requested={state.requested}
            loading={state.loading}
            serverStarting={server === "starting"}
            error={state.error}
            onPrepare={state.prepare}
            onCompare={state.compare}
            onSample={state.loadSample}
          />
        </div>
      </header>

      <main>
        <div className="stage">
          <Suspense fallback={<div className="map" />}>
            <RouteMap
              plan={plan}
              corridor={state.corridor}
              selected={selected}
              onSelect={state.select}
            />
          </Suspense>
          {plan?.sample && !state.loading && (
            <p className="sample-label">Sample data, not a live forecast</p>
          )}
        </div>
        <Verdict
          plan={plan}
          loading={state.loading}
          serverStarting={server === "starting"}
          error={state.error}
          onRetry={state.retry}
          onSample={state.loadSample}
          onExample={({ origin, destination }) =>
            state.compare({
              origin,
              destination,
              departure: tomorrowMorning(),
              load_lb: DEFAULT_LOAD_LB,
              interval_mi: DEFAULT_INTERVAL,
            })
          }
        />
        {plan && route && selected && (
          <section className="comparison" aria-label="Route comparison" aria-busy={state.loading}>
            <div className="comparison-bar">
              <ForecastControls plan={plan} route={route} />
              <Legend plan={plan} />
            </div>
            {phone ? (
              <>
                <div className="phone-slider">
                  <HourMarks plan={plan} />
                  <HourSlider plan={plan} />
                </div>
                <RouteList plan={plan} selected={selected} onSelect={state.select} />
              </>
            ) : (
              <RouteTable plan={plan} selected={selected} onSelect={state.select} />
            )}
            <Notes plan={plan} heatmapError={state.heatmapError} />
          </section>
        )}
      </main>
    </div>
  );
}

function TripSummary({ plan, onEdit }: { plan: Plan; onEdit: () => void }) {
  return (
    <div className="trip-summary">
      <p>
        <strong>
          {cityOnly(plan.origin.label)} to {cityOnly(plan.destination.label)}
        </strong>
        <span>
          {whole(plan.load_lb)} lb, leaving {dayAndTime(wallClock(plan.departure))}
        </span>
      </p>
      <button type="button" className="button quiet" onClick={onEdit}>
        <Pencil size={16} aria-hidden />
        Edit
      </button>
    </div>
  );
}
