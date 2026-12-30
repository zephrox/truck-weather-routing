import type { Checkpoint, Level, Route } from "../types";

/** One entry per level, in order. The colours match the --risk-* tokens in tokens.css. */
export const LEVELS: { id: Level; name: string; color: string }[] = [
  { id: "low", name: "Low", color: "#3f938a" },
  { id: "moderate", name: "Moderate", color: "#f2cf4a" },
  { id: "high", name: "High", color: "#f7913a" },
  { id: "severe", name: "Severe", color: "#f5484f" },
  { id: "no_travel", name: "No Travel", color: "#dcb0ff" },
  { id: "unknown", name: "Unknown", color: "#8496a8" },
];

const byId = new Map(LEVELS.map((level) => [level.id, level]));

export const levelName = (id: Level) => byId.get(id)?.name ?? "Unknown";
export const levelColor = (id: Level) => byId.get(id)?.color ?? "#8496a8";

export const severity = (level: Level) =>
  level === "unknown" ? -1 : LEVELS.findIndex(({ id }) => id === level);

/** The checkpoint that explains a route best: its worst level, and the strongest reading there. */
export function worstCheckpoint(route: Route): Checkpoint {
  const strength = (c: Checkpoint) =>
    severity(c.level) * 1000 +
    (c.cause === "wind"
      ? (c.wind_mph ?? 0)
      : c.cause === "snow"
        ? (c.snow_in_hr ?? 0) * 10
        : (c.rain_in_hr ?? 0) * 40);
  return route.checkpoints.reduce((a, b) => (strength(b) > strength(a) ? b : a));
}
