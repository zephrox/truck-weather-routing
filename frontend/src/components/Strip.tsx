import { levelName } from "../lib/risk";
import { interpolate, stretches } from "../lib/track";
import type { Route } from "../types";

/** A route as a bar of time: how long it stays at each risk level, in driving order. */
export function Strip({ route, seconds }: { route: Route; seconds: number }) {
  const at = (mile: number) =>
    Math.min(100, (interpolate(mile, route.track.miles, route.track.seconds) / seconds) * 100);
  const parts = stretches(route);
  const summary = parts
    .map((part) => `${levelName(part.level)} to mile ${Math.round(part.endMile)}`)
    .join(", ");
  return (
    <div className="strip" role="img" aria-label={`Route ${route.id} risk by hour: ${summary}`}>
      {parts.map((part) => {
        const start = at(part.startMile);
        return (
          <span
            key={part.startMile}
            className={`risk-${part.level}`}
            style={{ left: `${start}%`, width: `${at(part.endMile) - start}%` }}
          />
        );
      })}
    </div>
  );
}
