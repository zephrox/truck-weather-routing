import { useEffect, useId, useState } from "react";
import type { ApiError } from "../api";
import { cityOnly } from "../lib/format";
import {
  DAY_MS,
  DEFAULT_INTERVAL,
  DEFAULT_LOAD_LB,
  dateTimeValue,
  type TripDraft,
  tomorrowMorning,
} from "../lib/trips";
import type { Interval, Place, Plan, TripRequest } from "../types";
import { PlaceField } from "./PlaceField";

interface Props {
  plan: Plan | null;
  requested: TripDraft | null;
  loading: boolean;
  serverStarting: boolean;
  error: ApiError | null;
  onPrepare: (trip: TripRequest) => void;
  onCompare: (trip: TripDraft) => void;
  onSample: () => void;
}

const INTERVALS: Interval[] = [10, 25, 50];
const SETTLED_MS = 350;
// One end changed from the trip on screen: the other is probably about to change too.
const HALF_CHANGED_MS = 2_000;

const loadText = (pounds: number) => pounds.toLocaleString("en-US");
const asPlace = (end: Place | string) => (typeof end === "string" ? null : end);
const isTyped = (end: Place | string) => typeof end !== "string" || end.trim().length >= 2;
const parseLoad = (text: string) => Number(text.replace(/[,\s]|lbs?$/gi, ""));

export function TripForm({
  plan,
  requested,
  loading,
  serverStarting,
  error,
  onPrepare,
  onCompare,
  onSample,
}: Props) {
  const id = useId();
  const [origin, setOrigin] = useState<Place | string>("");
  const [destination, setDestination] = useState<Place | string>("");
  const [departure, setDeparture] = useState(tomorrowMorning);
  const [load, setLoad] = useState(() => loadText(DEFAULT_LOAD_LB));
  const [interval, setInterval] = useState<Interval>(DEFAULT_INTERVAL);
  const [problems, setProblems] = useState<Record<string, string>>({});

  // The sample fills in the form, so the trip on screen always matches the fields.
  useEffect(() => {
    if (!plan) return;
    setOrigin(plan.origin);
    setDestination(plan.destination);
    setDeparture(plan.departure.slice(0, 16));
    setLoad(loadText(plan.load_lb));
    setProblems({});
  }, [plan]);

  // So does an example trip, straight away rather than when its answer arrives.
  useEffect(() => {
    if (!requested) return;
    setOrigin(requested.origin);
    setDestination(requested.destination);
    setDeparture(requested.departure);
    setLoad(loadText(requested.load_lb));
    setInterval(requested.interval_mi);
    setProblems({});
  }, [requested]);

  useEffect(() => {
    if (error?.field) setProblems({ [error.field]: error.message });
  }, [error]);

  // Planning starts once the form is complete and still, while the driver checks the rest.
  useEffect(() => {
    const loadLb = parseLoad(load);
    if (typeof origin === "string" || typeof destination === "string") return;
    if (!departure || !load.trim() || !(loadLb >= 0) || loading) return;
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
    if (!isTyped(origin)) found.origin = "Choose where the trip starts.";
    if (!isTyped(destination)) found.destination = "Choose where the trip ends.";
    if (!departure) found.departure = "Enter a departure date and time.";
    if (!load.trim() || !Number.isFinite(loadLb) || loadLb < 0) {
      found.load_lb = "Enter the load in pounds, such as 42,000.";
    }
    setProblems(found);
    if (!Object.keys(found).length) {
      onCompare({ origin, destination, departure, load_lb: loadLb, interval_mi: interval });
    }
  };

  const change = (field: string, set: (value: Place | string) => void) => {
    return (value: Place | string) => {
      set(value);
      setProblems(({ [field]: _, ...others }) => others);
    };
  };

  const zone = typeof origin !== "string" ? `${cityOnly(origin.label)} time` : "time at the origin";
  return (
    <form className="trip-form" onSubmit={submit} noValidate>
      <PlaceField
        label="From"
        value={asPlace(origin)}
        error={problems.origin}
        serverStarting={serverStarting}
        onChange={change("origin", setOrigin)}
      />
      <PlaceField
        label="To"
        value={asPlace(destination)}
        error={problems.destination}
        serverStarting={serverStarting}
        onChange={change("destination", setDestination)}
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
            if (load.trim() && Number.isFinite(value)) setLoad(loadText(value));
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
