/**
 * The free weather limit counts per address, and a free host shares its address with other
 * apps. When the server is refused, this browser asks Open-Meteo itself and hands the answer
 * back. The server still reads it and applies every rule.
 */

export interface WeatherRequest {
  points: [number, number][];
  /** Unix times of the first and last hour needed. */
  start: number;
  end: number;
}

export interface VisitorWeather {
  points: [number, number][];
  places: unknown[];
}

const PLACES_PER_REQUEST = 100;

const isoHour = (time: number) => new Date(time * 1000).toISOString().slice(0, 16);

async function read(
  points: [number, number][],
  { start, end }: WeatherRequest,
  signal: AbortSignal,
) {
  // The same request the server makes, in backend/planner/providers/open_meteo.py.
  const query = new URLSearchParams({
    latitude: points.map(([lat]) => lat.toFixed(2)).join(","),
    longitude: points.map(([, lon]) => lon.toFixed(2)).join(","),
    hourly: "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall",
    wind_speed_unit: "mph",
    precipitation_unit: "inch",
    timeformat: "unixtime",
    timezone: "GMT",
    start_hour: isoHour(start),
    end_hour: isoHour(end),
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal });
  if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}`);
  const body = await response.json();
  const places: { hourly: { time: number[] }; hourly_units: unknown }[] = Array.isArray(body)
    ? body
    : [body];
  // Only the first time is needed to place the rest, which keeps the upload small.
  return places.map(({ hourly, hourly_units }) => ({
    hourly: { ...hourly, time: hourly.time.slice(0, 1) },
    hourly_units,
  }));
}

export async function fetchWeather(
  request: WeatherRequest,
  signal: AbortSignal,
): Promise<VisitorWeather> {
  const { points } = request;
  const batches = [];
  for (let from = 0; from < points.length; from += PLACES_PER_REQUEST) {
    batches.push(read(points.slice(from, from + PLACES_PER_REQUEST), request, signal));
  }
  return { points, places: (await Promise.all(batches)).flat() };
}
