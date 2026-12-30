import { useEffect, useId, useState } from "react";
import type { ApiError } from "../api";
import { cityOnly } from "../lib/format";
import type { Interval, Place, Plan, TripRequest } from "../types";
import { PlaceField } from "./PlaceField";

interface Props {
  plan: Plan | null;
  loading: boolean;
  error: ApiError | null;
  onPrepare: (trip: TripRequest) => void;
  onCompare: (trip: TripRequest) => void;
  onSample: () => void;
}

const INTERVALS: Interval[] = [10, 25, 50];
const DAY_MS = 86_400_000;
const SETTLED_MS = 350;
// One end changed from the trip on screen: the other is probably about to change too.
const HALF_CHANGED_MS = 2_000;

const dateTimeValue = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

function tomorrowMorning(): string {
  return `${dateTimeValue(new Date(Date.now() + DAY_MS)).slice(0, 10)}T06:00`;
}

const parseLoad = (text: string) => Number(text.replace(/[,\s]|lbs?$/gi, ""));

export function TripForm({ plan, loading, error, onPrepare, onCompare, onSample }: Props) {
  const id = useId();
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [departure, setDeparture] = useState(tomorrowMorning);
  const [load, setLoad] = useState("42,000");
  const [interval, setInterval] = useState<Interval>(25);
  const [problems, setProblems] = useState<Record<string, string>>({});

  // The sample fills in the form, so the trip on screen always matches the fields.
  useEffect(() => {
    if (!plan) return;
    setOrigin(plan.origin);
    setDestination(plan.destination);
    setDeparture(plan.departure.slice(0, 16));
    setLoad(plan.load_lb.toLocaleString("en-US"));
    setProblems({});
  }, [plan]);

  useEffect(() => {
    if (error?.field) setProblems({ [error.field]: error.message });
  }, [error]);

  // Planning starts once the form is complete and still, while the driver checks the rest.
  useEffect(() => {
    const loadLb = parseLoad(load);
    if (!origin || !destination || !departure || !load.trim() || !(loadLb >= 0) || loading) return;
    // The sample fills in both ends, but nobody has asked for that trip live.
    if (plan?.sample && origin === plan.origin && destination === plan.destination) return;
    const trip = { origin, destination, departure, load_lb: loadLb, interval_mi: interval };
    const halfChanged =
      plan !== null &&
      (origin.label === plan.origin.label) !== (destination.label === plan.destination.label);
    const wait = halfChanged ? HALF_CHANGED_MS : SETTLED_MS;
    const timer = setTimeout(() => onPrepare(trip), wait);
    return () => clearTimeout(timer);
  }, [origin, destination, departure, load, interval, loading, plan, onPrepare]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const loadLb = parseLoad(load);
    const found: Record<string, string> = {};
    if (!origin) found.origin = "Choose where the trip starts.";
    if (!destination) found.destination = "Choose where the trip ends.";
    if (!departure) found.departure = "Enter a departure date and time.";
    if (!load.trim() || !Number.isFinite(loadLb) || loadLb < 0) {
      found.load_lb = "Enter the load in pounds, such as 42,000.";
    }
    setProblems(found);
    if (origin && destination && !Object.keys(found).length) {
      onCompare({ origin, destination, departure, load_lb: loadLb, interval_mi: interval });
    }
  };

  const zone = origin ? `${cityOnly(origin.label)} time` : "time at the origin";
  return (
    <form className="trip-form" onSubmit={submit} noValidate>
      <PlaceField label="From" value={origin} error={problems.origin} onChange={setOrigin} />
      <PlaceField
        label="To"
        value={destination}
        error={problems.destination}
        onChange={setDestination}
      />
      <div className="field departure-field">
        <label htmlFor={`${id}-departure`}>Departure, {zone}</label>
        <input
          id={`${id}-departure`}
          type="datetime-local"
          value={departure}
          min={dateTimeValue(new Date(Date.now() - DAY_MS))}
          max={dateTimeValue(new Date(Date.now() + 8 * DAY_MS))}
          aria-invalid={Boolean(problems.departure)}
          aria-describedby={problems.departure ? `${id}-departure-error` : undefined}
          onChange={(event) => setDeparture(event.target.value)}
        />
        {problems.departure && (
          <p className="field-error" id={`${id}-departure-error`}>
            {problems.departure}
          </p>
        )}
      </div>
      <div className="field load-field">
        <label htmlFor={`${id}-load`}>Load, lb</label>
        <input
          id={`${id}-load`}
          type="text"
          inputMode="numeric"
          value={load}
          aria-invalid={Boolean(problems.load_lb)}
          aria-describedby={problems.load_lb ? `${id}-load-error` : undefined}
          onChange={(event) => setLoad(event.target.value)}
          onBlur={() => {
            const value = parseLoad(load);
            if (load.trim() && Number.isFinite(value)) setLoad(value.toLocaleString("en-US"));
          }}
        />
        {problems.load_lb && (
          <p className="field-error" id={`${id}-load-error`}>
            {problems.load_lb}
          </p>
        )}
      </div>
      <fieldset className="field interval-field">
        <legend>Check weather every</legend>
        <div className="segments">
          {INTERVALS.map((miles) => (
            <label key={miles}>
              <input
                type="radio"
                name={`${id}-interval`}
                checked={interval === miles}
                onChange={() => setInterval(miles)}
              />
              <span>{miles} mi</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={loading}>
          Compare routes
        </button>
        <button type="button" className="button quiet" onClick={onSample} disabled={loading}>
          Sample storm
        </button>
      </div>
    </form>
  );
}
