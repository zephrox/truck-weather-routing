import type { Interval, Place, TripRequest } from "../types";

/** A trip as it stands in the form. An end typed but not picked from the list is still text. */
export type TripDraft = Omit<TripRequest, "origin" | "destination"> & {
  origin: Place | string;
  destination: Place | string;
};

export const DAY_MS = 86_400_000;
export const DEFAULT_LOAD_LB = 42_000;
export const DEFAULT_INTERVAL: Interval = 25;

export const dateTimeValue = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

export const tomorrowMorning = () =>
  `${dateTimeValue(new Date(Date.now() + DAY_MS)).slice(0, 10)}T06:00`;

/** Real trips to start from. Their places are known, so they need no search. */
export const EXAMPLES: { name: string; origin: Place; destination: Place }[] = [
  {
    name: "Sacramento to Reno",
    origin: { label: "Sacramento, CA", lat: 38.5816, lon: -121.4944 },
    destination: { label: "Reno, NV", lat: 39.5296, lon: -119.8138 },
  },
  {
    name: "Chicago to Denver",
    origin: { label: "Chicago, IL", lat: 41.85, lon: -87.65 },
    destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9847 },
  },
];
