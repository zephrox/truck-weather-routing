/** The shapes the API sends. Kept in step with backend/planner/serializers.py. */

export type Level = "low" | "moderate" | "high" | "severe" | "no_travel" | "unknown";
export type RouteId = "A" | "B" | "C";
export type Interval = 10 | 25 | 50;

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

export interface Checkpoint {
  mile: number;
  start_mile: number;
  end_mile: number;
  lat: number;
  lon: number;
  near: { label: string; miles: number };
  eta: string;
  zone: string;
  level: Level;
  cause: "wind" | "rain" | "snow" | null;
  raised_by_load: boolean;
  wind_mph: number | null;
  gust_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
}

export interface Track {
  coordinates: [number, number][];
  miles: number[];
  seconds: number[];
}

export interface Route {
  id: RouteId;
  via: string[];
  length_mi: number;
  duration_s: number;
  arrival: string;
  arrival_zone: string;
  worst_level: Level;
  miles_by_level: Record<Level, number>;
  average_risk: number | null;
  blocked: boolean;
  lacks_data: boolean;
  strong_gust_mph: number | null;
  track: Track;
  checkpoints: Checkpoint[];
}

export type Rule =
  "no_travel" | "missing_data" | "severe_miles" | "high_miles" | "average_risk" | "travel_time";

export type Notice =
  | "interval_widened"
  | "fewer_routes"
  | "beyond_slider"
  | "long_drive"
  | "heavy_load"
  | "stale_weather";

export interface Plan {
  id: string;
  sample: boolean;
  origin: Place;
  destination: Place;
  departure: string;
  departure_zone: string;
  load_lb: number;
  interval_mi: Interval;
  slider_hours: number;
  notices: Notice[];
  weather_updated_at: string;
  recommendation: {
    outcome: "recommended" | "do_not_depart" | "not_enough_data";
    route_id: RouteId | null;
    order: RouteId[];
    decided_by: Rule | null;
    compared_with: RouteId | null;
  };
  routes: Route[];
}

export interface Corridor {
  bounds: [number, number, number, number];
  columns: number;
  rows: number;
  /** Pairs of first cell index and run length. */
  runs: number[];
  /** One digit per cell for each hour. 9 means unknown. */
  hours: string[];
}

export interface TripRequest {
  origin: Place;
  destination: Place;
  departure: string;
  load_lb: number;
  interval_mi: Interval;
}
