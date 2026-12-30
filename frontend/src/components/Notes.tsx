import { timeOfDay } from "../lib/format";
import type { Notice, Plan } from "../types";

const TEXT: Record<Notice, (plan: Plan) => string> = {
  stale_weather: () => "The weather service is not answering, so this is an older forecast.",
  fewer_routes: (plan) =>
    plan.routes.length === 1
      ? "No other truck route is different enough to compare."
      : `Only ${plan.routes.length} truck routes are different enough to compare.`,
  interval_widened: (plan) =>
    `This trip is too long for that many checks, so weather is read every ${plan.interval_mi} miles.`,
  beyond_slider: (plan) =>
    `The slider stops at ${plan.slider_hours} hours. Risk covers the full trip.`,
  heavy_load: () => "This load may put the truck over the 80,000 lb federal limit.",
  long_drive: () => "Drive times leave out rest breaks.",
};

const ORDER: Notice[] = [
  "stale_weather",
  "fewer_routes",
  "interval_widened",
  "beyond_slider",
  "heavy_load",
  "long_drive",
];

export function Notes({ plan, heatmapError }: { plan: Plan; heatmapError: string | null }) {
  const updated = new Date(plan.weather_updated_at);
  const local = new Date(updated.getTime() - updated.getTimezoneOffset() * 60_000);
  return (
    <p className="notes">
      {heatmapError && <strong>Heatmap not loaded. {heatmapError} </strong>}
      {ORDER.filter((notice) => plan.notices.includes(notice))
        .map((notice) => TEXT[notice](plan))
        .join(" ")}{" "}
      {!plan.sample && (
        <>
          Forecast by <a href="https://open-meteo.com/">Open-Meteo</a>, read at {timeOfDay(local)}{" "}
          your time.
        </>
      )}
    </p>
  );
}
