import type { Checkpoint, Plan, Route } from "../types";
import { cityOnly, dayAndTime, duration, timeOfDay, wallClock, whole } from "./format";

export interface Verdict {
  title: string;
  reason: string;
  detail: string;
}

const count = (miles: number) => (Math.round(miles) === 0 ? "No" : whole(miles));

/** "Kansas City, MO", or how far away it is when the road only passes in the distance. */
export const nearText = ({ near }: Checkpoint) =>
  near.miles <= 15 ? near.label : `${near.miles} mi from ${near.label}`;

/** What the weather is doing at a checkpoint, in the words of the rule that set its level. */
export function causeText(checkpoint: Checkpoint, loadLb: number): string {
  switch (checkpoint.cause) {
    case "wind": {
      const wind = `${Math.round(checkpoint.wind_mph ?? 0)} mph wind`;
      return checkpoint.raised_by_load ? `${wind} with a ${whole(loadLb)} lb load` : wind;
    }
    case "rain":
      return `${checkpoint.rain_in_hr} in/hr of rain`;
    case "snow":
      return `${checkpoint.snow_in_hr} in/hr of snow`;
    default:
      return checkpoint.level === "unknown" ? "No forecast here" : "No weather risk";
  }
}

function timeAgainst(best: Route, other: Route, subject = ""): string {
  const seconds = best.duration_s - other.duration_s;
  if (subject) return seconds > 60 ? `${subject} takes ${duration(seconds)} longer.` : "";
  if (Math.abs(seconds) < 60) return "Takes the same time.";
  return seconds > 0 ? `Takes ${duration(seconds)} longer.` : `Also ${duration(-seconds)} faster.`;
}

function reasonFor(plan: Plan, best: Route, other: Route): string {
  const name = `Route ${other.id}`;
  const time = timeAgainst(best, other);
  switch (plan.recommendation.decided_by) {
    case "no_travel":
      return `${name} meets No Travel weather. ${timeAgainst(best, other, `Route ${best.id}`)}`.trim();
    case "missing_data":
      return `${name} is missing too much of its forecast. ${timeAgainst(best, other, `Route ${best.id}`)}`.trim();
    case "severe_miles":
      return `${count(best.miles_by_level.severe)} Severe miles, against ${whole(other.miles_by_level.severe)} on ${name}. ${time}`;
    case "high_miles":
      return `${count(best.miles_by_level.high)} High miles, against ${whole(other.miles_by_level.high)} on ${name}. ${time}`;
    case "average_risk":
      return `Average risk of ${best.average_risk?.toFixed(2)}, against ${other.average_risk?.toFixed(2)} on ${name}. ${time}`;
    default: {
      const saved = other.duration_s - best.duration_s;
      return saved < 60
        ? `Same risk and drive time as ${name}.`
        : `Same risk as ${name}, and ${duration(saved)} faster.`;
    }
  }
}

export function verdictFor(plan: Plan): Verdict {
  const { outcome, route_id, compared_with, order } = plan.recommendation;
  const find = (id: string | null) => plan.routes.find((route) => route.id === id);

  if (outcome === "do_not_depart") {
    const route = find(order[0]) ?? plan.routes[0];
    const block = route.checkpoints.find((c) => c.level === "no_travel");
    return {
      title: "Do not depart",
      reason: "Every route meets No Travel weather.",
      detail: block
        ? `Route ${route.id} is blocked at ${dayAndTime(wallClock(block.eta))} near ${block.near.label}: ${causeText(block, plan.load_lb)}.`
        : "",
    };
  }
  if (outcome === "not_enough_data") {
    return {
      title: "Not enough data",
      reason: "The forecast is missing for too much of every open route.",
      detail: "Unknown miles are never counted as safe. Try again in a few minutes.",
    };
  }

  const best = find(route_id) ?? plan.routes[0];
  const other = find(compared_with);
  const arrival = wallClock(best.arrival);
  return {
    title: `Take Route ${best.id}`,
    reason: other ? reasonFor(plan, best, other) : "It is the only truck route found.",
    detail: `Arrives ${dayAndTime(arrival)}, ${cityOnly(plan.destination.label)} time.`,
  };
}

export { timeOfDay };
