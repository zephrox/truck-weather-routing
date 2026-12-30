import { Pause, Play } from "lucide-react";
import { type CSSProperties, useEffect, useRef } from "react";
import { clock, useClock } from "../lib/clock";
import { addHours, cityOnly, dayAndTime, timeOfDay, wallClock, weekday } from "../lib/format";
import { LEVELS, levelName } from "../lib/risk";
import { nearText } from "../lib/verdict";
import type { Plan, Route } from "../types";

/** The forecast slider. A real range input covers the timeline, so drag, touch and keys all work. */
export function HourSlider({ plan }: { plan: Plan }) {
  const root = useRef<HTMLDivElement>(null);
  const hour = useClock((c) => Math.round(c.hour));
  const departure = wallClock(plan.departure);

  useEffect(() => {
    const move = () => {
      // Set on the parent, so the hour marks can step aside for the playhead's label.
      root.current?.parentElement?.style.setProperty(
        "--at",
        String(clock.hour / plan.slider_hours),
      );
    };
    move();
    return clock.subscribe(move);
  }, [plan]);

  const moment = addHours(departure, hour);
  return (
    <div className="slider" ref={root}>
      <input
        type="range"
        min={0}
        max={plan.slider_hours}
        step={0.05}
        value={hour}
        aria-label="Forecast hour after departure"
        aria-valuetext={`${hour} hours after departure, ${dayAndTime(moment)}`}
        onChange={(event) => {
          clock.pause();
          clock.set(Number(event.target.value));
        }}
        onPointerUp={() => clock.moveTo(clock.hour)}
        onKeyDown={(event) => {
          const step = {
            ArrowRight: 1,
            ArrowUp: 1,
            ArrowLeft: -1,
            ArrowDown: -1,
            PageUp: 6,
            PageDown: -6,
          }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          clock.moveTo(Math.round(clock.hour) + step);
        }}
      />
      <div className="playhead" aria-hidden>
        <span>{timeOfDay(moment).replace(":00", "")}</span>
      </div>
    </div>
  );
}

/** Marks every twelve hours, naming the day when it changes. */
export function HourMarks({ plan }: { plan: Plan }) {
  const departure = wallClock(plan.departure);
  const marks = Array.from({ length: Math.ceil(plan.slider_hours / 12) }, (_, i) => i * 12);
  return (
    <div className="hour-marks" aria-hidden>
      {marks.map((hours, i) => {
        const at = addHours(departure, hours);
        const newDay = i === 0 || weekday(at) !== weekday(addHours(departure, hours - 12));
        const time = timeOfDay(at).replace(":00", "");
        return (
          <span key={hours} style={{ "--mark": hours / plan.slider_hours } as CSSProperties}>
            {newDay ? `${weekday(at)} ${time}` : time}
          </span>
        );
      })}
    </div>
  );
}

/** Play button, the time shown, and what the truck meets at that moment. */
export function ForecastControls({ plan, route }: { plan: Plan; route: Route }) {
  const playing = useClock((c) => c.playing);
  const hour = useClock((c) => Math.round(c.hour));
  const moment = addHours(wallClock(plan.departure), hour);
  return (
    <div className="controls">
      <button
        type="button"
        className="play"
        aria-label={playing ? "Pause the forecast" : "Play the forecast"}
        onClick={() => clock.toggle()}
      >
        {playing ? (
          <Pause size={18} fill="currentColor" aria-hidden />
        ) : (
          <Play size={18} fill="currentColor" aria-hidden />
        )}
      </button>
      <div>
        <p className="controls-time">
          {dayAndTime(moment)} <span>{cityOnly(plan.origin.label)} time</span>
        </p>
        <TruckStatus plan={plan} route={route} />
      </div>
    </div>
  );
}

function TruckStatus({ plan, route }: { plan: Plan; route: Route }) {
  // The checkpoint in force changes a few dozen times a trip, not on every frame.
  const index = useClock((c) => checkpointAt(route, c.hour * 3600));
  if (index < 0) {
    return (
      <p className="truck-status">
        Route {route.id} has arrived in {cityOnly(plan.destination.label)}
      </p>
    );
  }
  const checkpoint = route.checkpoints[index];
  return (
    <p className="truck-status">
      <span className={`dot risk-${checkpoint.level}`} aria-hidden />
      Route {route.id}: {levelName(checkpoint.level)}, {nearText(checkpoint)}
    </p>
  );
}

function checkpointAt(route: Route, seconds: number): number {
  if (seconds >= route.duration_s) return -1;
  const { miles, seconds: times } = route.track;
  let low = 0;
  let high = times.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (times[middle] <= seconds) low = middle;
    else high = middle;
  }
  const span = times[high] - times[low] || 1;
  const mile = miles[low] + ((seconds - times[low]) / span) * (miles[high] - miles[low]);
  const index = route.checkpoints.findIndex((c) => mile <= c.end_mile);
  return index < 0 ? route.checkpoints.length - 1 : index;
}

export function Legend({ plan }: { plan: Plan }) {
  const missing = plan.routes.some((route) => route.miles_by_level.unknown > 0);
  return (
    <ul className="legend" aria-label="Risk levels">
      {LEVELS.filter(({ id }) => id !== "unknown" || missing).map(({ id, name }) => (
        <li key={id}>
          <span className={`dot risk-${id}`} aria-hidden />
          {name}
        </li>
      ))}
    </ul>
  );
}
