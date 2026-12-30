import { cityOnly, dayAndTime, duration, miles, milesCell, wallClock } from "../lib/format";
import { riskNote } from "../lib/verdict";
import type { Level, Plan, Route, RouteId, Rule } from "../types";
import { Strip } from "./Strip";
import { HourMarks, HourSlider } from "./Timeline";

interface Props {
  plan: Plan;
  selected: RouteId;
  onSelect: (id: RouteId) => void;
}

interface Column {
  rule: Rule;
  title: string;
  value: (route: Route) => string;
  bad?: (route: Route) => Level | null;
}

/** The columns follow the order in which the rules are applied, so the table shows the reasoning. */
const COLUMNS: Column[] = [
  {
    rule: "no_travel",
    title: "No Travel mi",
    value: (r) => milesCell(r.miles_by_level.no_travel),
    bad: (r) => (r.miles_by_level.no_travel > 0 ? "no_travel" : null),
  },
  {
    rule: "severe_miles",
    title: "Severe mi",
    value: (r) => milesCell(r.miles_by_level.severe),
    bad: (r) => (r.miles_by_level.severe > 0 ? "severe" : null),
  },
  { rule: "high_miles", title: "High mi", value: (r) => milesCell(r.miles_by_level.high) },
  { rule: "average_risk", title: "Avg risk", value: (r) => r.average_risk?.toFixed(2) ?? "None" },
  { rule: "travel_time", title: "Drive time", value: (r) => duration(r.duration_s) },
];

const inOrder = (plan: Plan) =>
  plan.recommendation.order.flatMap((id) => plan.routes.find((route) => route.id === id) ?? []);

const viaText = (route: Route) =>
  route.via.length ? `via ${route.via.map(cityOnly).join(", ")}` : "";

function outcome(route: Route): string {
  if (route.blocked) return "Do not travel";
  if (route.lacks_data) return "Too little forecast";
  return `Arrives ${dayAndTime(wallClock(route.arrival))}`;
}

const behindFastest = (route: Route, fastest: number) =>
  route.duration_s - fastest >= 60 ? `+${duration(route.duration_s - fastest)}` : "";

/** The weather behind a route's risk. */
function Why({ route }: { route: Route }) {
  const { level, text } = riskNote(route);
  return (
    <span className="why" title={text}>
      <span className={`dot risk-${level}`} aria-hidden />
      <span>{text}</span>
    </span>
  );
}

export function RouteTable({ plan, selected, onSelect }: Props) {
  const { decided_by, route_id, compared_with } = plan.recommendation;
  const fastest = Math.min(...plan.routes.map((route) => route.duration_s));
  return (
    <div className="route-table">
      <table>
        <caption className="visually-hidden">Routes compared, best first</caption>
        <thead>
          <tr>
            <th scope="col" className="col-route">
              Best first
            </th>
            <th scope="col" className="col-time">
              <span className="visually-hidden">Risk by hour</span>
              <HourMarks plan={plan} />
            </th>
            {COLUMNS.map(({ rule, title }) => (
              <th key={rule} scope="col" className="number">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {inOrder(plan).map((route) => (
            <tr
              key={route.id}
              data-selected={route.id === selected}
              onClick={() => onSelect(route.id)}
            >
              <th scope="row">
                <button
                  type="button"
                  aria-pressed={route.id === selected}
                  onClick={() => onSelect(route.id)}
                >
                  <strong>Route {route.id}</strong>
                  <span>{viaText(route)}</span>
                </button>
              </th>
              <td>
                <Strip route={route} seconds={plan.slider_hours * 3600} />
                <p className="strip-note">
                  <span className={route.blocked ? "blocked" : undefined}>{outcome(route)}</span>
                  <Why route={route} />
                </p>
              </td>
              {COLUMNS.map(({ rule, value, bad }) => {
                const decides =
                  rule === decided_by && (route.id === route_id || route.id === compared_with);
                const level = bad?.(route);
                return (
                  <td
                    key={rule}
                    className={level ? `number text-${level}` : "number"}
                    data-decides={decides || undefined}
                  >
                    {value(route)}
                    {rule === "travel_time" && (
                      <small>{behindFastest(route, fastest) || "Fastest"}</small>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <HourSlider plan={plan} />
    </div>
  );
}

/** The same comparison for a phone: one block per route, with the bar across the full width. */
export function RouteList({ plan, selected, onSelect }: Props) {
  const fastest = Math.min(...plan.routes.map((route) => route.duration_s));
  return (
    <ol className="route-list" aria-label="Routes compared, best first">
      {inOrder(plan).map((route) => (
        <li key={route.id}>
          <button
            type="button"
            aria-pressed={route.id === selected}
            onClick={() => onSelect(route.id)}
          >
            <span className="route-list-name">
              <strong>Route {route.id}</strong> {viaText(route)}
            </span>
            <span className="route-list-time">
              {duration(route.duration_s)}
              <small>{behindFastest(route, fastest) || "Fastest"}</small>
            </span>
            <Strip route={route} seconds={route.duration_s} />
            <span className={route.blocked ? "route-list-note blocked" : "route-list-note"}>
              {outcome(route)}
            </span>
            <span className="route-list-miles">{worstMiles(route)}</span>
            <Why route={route} />
          </button>
        </li>
      ))}
    </ol>
  );
}

function worstMiles(route: Route): string {
  const { no_travel, severe, high } = route.miles_by_level;
  if (no_travel) return `${milesCell(no_travel)} mi No Travel`;
  if (severe) return `${milesCell(severe)} mi Severe`;
  if (high) return `${milesCell(high)} mi High`;
  return miles(route.length_mi);
}
