import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { expandRuns } from "../map/heatmap";
import { placeLetters } from "../map/planLayers";
import type { Checkpoint, Level, Plan, Route, RouteId, TripRequest } from "../types";
import { addHours, dayAndTime, duration, milesCell, wallClock } from "./format";
import { Preparer } from "./prepare";
import { interpolate, positionAtTime, sliceTrack, stretches } from "./track";
import { causeText, riskNote, verdictFor } from "./verdict";

const track = {
  coordinates: [
    [-90, 41],
    [-91, 41],
    [-92, 40],
  ] as [number, number][],
  miles: [0, 50, 100],
  seconds: [0, 3600, 9000],
};

function checkpoint(level: Level, start: number, end: number, more = {}): Checkpoint {
  return {
    mile: (start + end) / 2,
    start_mile: start,
    end_mile: end,
    lat: 41,
    lon: -91,
    near: { label: "Omaha, NE", miles: 4 },
    eta: "2027-01-04T14:07-06:00",
    zone: "CST",
    level,
    cause: null,
    raised_by_load: false,
    wind_mph: 5,
    gust_mph: 8,
    rain_in_hr: 0,
    snow_in_hr: 0,
    ...more,
  };
}

function route(id: RouteId, more: Partial<Route> = {}): Route {
  return {
    id,
    via: [],
    length_mi: 100,
    duration_s: 9000,
    arrival: "2027-01-04T22:25-07:00",
    arrival_zone: "MST",
    worst_level: "low",
    miles_by_level: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0, unknown: 0 },
    average_risk: 0,
    blocked: false,
    lacks_data: false,
    strong_gust_mph: null,
    track,
    checkpoints: [checkpoint("low", 0, 100)],
    ...more,
  };
}

function plan(recommendation: Partial<Plan["recommendation"]>, routes: Route[]): Plan {
  return {
    id: "x",
    sample: false,
    origin: { label: "Chicago, IL", lat: 41.9, lon: -87.6 },
    destination: { label: "Denver, CO", lat: 39.7, lon: -105 },
    departure: "2027-01-04T06:00:00-06:00",
    departure_zone: "CST",
    load_lb: 42000,
    interval_mi: 25,
    slider_hours: 48,
    notices: [],
    weather_updated_at: "2027-01-04T10:00:00+00:00",
    recommendation: {
      outcome: "recommended",
      route_id: "B",
      order: ["B", "A"],
      decided_by: "severe_miles",
      compared_with: "A",
      ...recommendation,
    },
    routes,
  };
}

describe("times", () => {
  it("shows the time as written, whatever zone the browser is in", () => {
    expect(dayAndTime(wallClock("2027-01-04T22:25-07:00"))).toBe("Mon 10:25 PM");
    expect(dayAndTime(wallClock("2027-01-04T06:00:00-06:00"))).toBe("Mon 6:00 AM");
  });
  it("moves to the next day after midnight", () => {
    expect(dayAndTime(addHours(wallClock("2027-01-04T20:00-06:00"), 8))).toBe("Tue 4:00 AM");
  });
  it("rounds minutes without ever showing 60", () => {
    expect(duration(7199)).toBe("2 h");
    expect(duration(62940)).toBe("17 h 29 min");
  });
});

describe("route geometry", () => {
  it("follows the drive time, not the distance", () => {
    expect(interpolate(6300, track.seconds, track.miles)).toBe(75);
    expect(positionAtTime(track, 1800)).toEqual([-90.5, 41]);
    expect(positionAtTime(track, 99999)).toEqual([-92, 40]);
  });
  it("cuts a stretch exactly at its miles", () => {
    expect(sliceTrack(track, 25, 75)).toEqual([
      [-90.5, 41],
      [-91, 41],
      [-91.5, 40.5],
    ]);
  });
  it("joins neighbours at the same level", () => {
    const checkpoints = [
      checkpoint("low", 0, 10),
      checkpoint("low", 10, 30),
      checkpoint("severe", 30, 60),
      checkpoint("low", 60, 100),
    ];
    expect(stretches(route("A", { checkpoints }))).toEqual([
      { level: "low", startMile: 0, endMile: 30 },
      { level: "severe", startMile: 30, endMile: 60 },
      { level: "low", startMile: 60, endMile: 100 },
    ]);
  });
  it("unpacks heatmap cells", () => {
    expect([...expandRuns([3, 2, 10, 3])]).toEqual([3, 4, 10, 11, 12]);
  });
});

describe("wording", () => {
  it("never shows a sliver of road as zero", () => {
    expect(milesCell(0.2)).toBe("<1");
    expect(milesCell(0)).toBe("0");
  });
  it("says how much sooner an equally safe route arrives", () => {
    const tie = { decided_by: "travel_time", route_id: "A", compared_with: "B" } as const;
    const best = route("A", { duration_s: 3600 });
    const reason = (seconds: number) =>
      verdictFor(plan(tie, [best, route("B", { duration_s: seconds })])).reason;
    expect(reason(10920)).toBe("Same risk as Route B, and 2 h 2 min faster.");
    expect(reason(3600)).toBe("Same risk and drive time as Route B.");
  });
  it("explains the choice against the fastest route", () => {
    const fastest = route("A", {
      miles_by_level: { low: 0, moderate: 0, high: 0, severe: 150, no_travel: 0, unknown: 0 },
    });
    const { title, reason } = verdictFor(plan({}, [fastest, route("B", { duration_s: 12900 })]));
    expect(title).toBe("Take Route B");
    expect(reason).toBe("No Severe miles, against 150 on Route A, which is 1 h 5 min faster.");
  });
  it("says what the faster route would cost when only the average differs", () => {
    const miles = (moderate: number) => ({ ...route("A").miles_by_level, moderate });
    const reason = (ours: number) =>
      verdictFor(
        plan({ decided_by: "average_risk" }, [
          route("A", { average_risk: 0.19, miles_by_level: miles(75) }),
          route("B", { duration_s: 12720, miles_by_level: miles(ours) }),
        ]),
      ).reason;
    expect(reason(0)).toBe(
      "Lowest risk overall. Route A is 1 h 2 min faster, but has 75 Moderate miles.",
    );
    expect(reason(25)).toContain("75 Moderate miles, against 25.");
  });
  it("gives the worst weather on a route, with its place and time", () => {
    const snow = { cause: "snow" as const, snow_in_hr: 1.3 };
    const checkpoints = [
      checkpoint("low", 0, 10),
      checkpoint("high", 10, 20, { ...snow, snow_in_hr: 1.1 }),
      checkpoint("high", 20, 30, { ...snow, near: { label: "Topeka, KS", miles: 22 } }),
      checkpoint("moderate", 30, 40, { cause: "wind", wind_mph: 34 }),
    ];
    expect(riskNote(route("A", { checkpoints }))).toEqual({
      level: "high",
      text: "1.3 in/hr snow 22 mi from Topeka, Mon 2:07 PM",
    });
    expect(riskNote(route("A")).text).toBe("Low risk all the way");
  });
  it("does not call a route low risk when part of its forecast is missing", () => {
    const partly = route("A", {
      miles_by_level: { ...route("A").miles_by_level, low: 60, unknown: 40 },
    });
    expect(riskNote(partly)).toEqual({ level: "unknown", text: "No forecast for 40 mi" });
  });
  it("names what blocks the trip", () => {
    const block = checkpoint("no_travel", 0, 100, {
      cause: "wind",
      raised_by_load: true,
      wind_mph: 47.2,
    });
    const verdict = verdictFor(
      plan({ outcome: "do_not_depart", route_id: null, order: ["A"] }, [
        route("A", { blocked: true, checkpoints: [block] }),
      ]),
    );
    expect(verdict.title).toBe("Do not depart");
    expect(verdict.detail).toBe(
      "Route A is blocked at Mon 2:07 PM near Omaha, NE: 47 mph wind with a 42,000 lb load.",
    );
  });
  it("does not call missing data safe", () => {
    expect(causeText(checkpoint("unknown", 0, 1), 0)).toBe("No forecast here");
  });
});

describe("planning ahead", () => {
  const trip = {
    origin: { label: "Chicago, IL", lat: 41.9, lon: -87.6 },
    destination: { label: "Denver, CO", lat: 39.7, lon: -105 },
    departure: "2027-01-04T06:00",
    load_lb: 42000,
    interval_mi: 25 as const,
  };
  const never = new AbortController().signal;
  const answer = () => ({
    plan: new Promise<Plan>(() => {}),
    corridor: new Promise<never>(() => {}),
  });

  it("reuses the answer for the same trip, and only once", () => {
    const start = vi.fn(answer);
    const preparer = new Preparer(start);
    preparer.prepare(trip);
    preparer.prepare({ ...trip });
    preparer.take(trip, never);
    expect(start).toHaveBeenCalledTimes(1);
    preparer.take(trip, never);
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("never shows an answer for a different load", () => {
    const start = vi.fn(answer);
    const preparer = new Preparer(start);
    preparer.prepare(trip);
    preparer.take({ ...trip, load_lb: 20000 }, never);
    expect(start.mock.lastCall).toEqual([{ ...trip, load_lb: 20000 }, never]);
  });
  it("tries again when planning ahead failed", async () => {
    const start = vi.fn(answer);
    start.mockReturnValueOnce({ ...answer(), plan: Promise.reject(new Error("offline")) });
    const preparer = new Preparer(start);
    preparer.prepare(trip);
    await Promise.resolve();
    preparer.take(trip, never);
    expect(start).toHaveBeenCalledTimes(2);
  });
});

describe("weather from the browser", () => {
  const trip = { departure: "2027-01-04T06:00", load_lb: 1, interval_mi: 25 } as TripRequest;
  const points = Array.from({ length: 150 }, (_, i) => [40, -90 - i / 100] as [number, number]);
  const refusal = {
    error: { code: "weather_limit", message: "Limit reached.", field: null },
    weather_request: { points, start: 1_798_700_400, end: 1_798_704_000 },
  };
  const place = { hourly: { time: [1, 2], rain: [0, 0] }, hourly_units: { rain: "inch" } };
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  afterEach(() => vi.unstubAllGlobals());

  it("fetches what the server could not, then sends the trip again", async () => {
    let sent = 0;
    const fake = vi.fn(async (url: string, _init?: RequestInit) => {
      if (!url.includes("open-meteo")) return sent++ ? answer({ id: "ok" }) : answer(refusal, 503);
      const count = new URL(url).searchParams.get("latitude")?.split(",").length ?? 0;
      return answer(Array(count).fill(place));
    });
    vi.stubGlobal("fetch", fake);
    expect(await api.plan(trip, new AbortController().signal)).toEqual({ id: "ok" });
    const last = JSON.parse(fake.mock.lastCall?.[1]?.body as string);
    expect(last.weather.points).toEqual(points);
    expect(last.weather.places).toHaveLength(150);
    expect(last.weather.places[0].hourly).toEqual({ time: [1], rain: [0, 0] });
  });
  it("shows the server's message when the browser is refused too", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("open-meteo") ? answer({}, 429) : answer(refusal, 503),
    );
    await expect(api.plan(trip, new AbortController().signal)).rejects.toThrow("Limit reached.");
  });
});

describe("the first visit", () => {
  afterEach(() => vi.unstubAllGlobals());
  const signal = new AbortController().signal;
  const found = { label: "Denver, CO", lat: 39.7, lon: -105 };

  it("matches a city that was typed but not picked", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ places: [found] })));
    expect(await api.resolvePlace("Denver", "destination", signal)).toEqual(found);
    expect(await api.resolvePlace(found, "destination", signal)).toBe(found);
  });
  it("points at the field when nothing matches", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ places: [] })));
    await expect(api.resolvePlace("Denvr", "origin", signal)).rejects.toMatchObject({
      field: "origin",
      message: "No match for “Denvr”. Add the state, or a full address.",
    });
  });
});

describe("the map", () => {
  it("keeps a route's letter clear of the weather labels", () => {
    // Three parallel roads, close together, each with a label in the middle.
    const roads = (["A", "B", "C"] as const).map((id, i) => {
      const lat = 41 - i * 0.6;
      const coordinates: [number, number][] = [
        [-88, lat],
        [-104, lat],
      ];
      return route(id, {
        track: { coordinates, miles: [0, 100], seconds: [0, 9000] },
        checkpoints: [checkpoint("severe", 0, 100, { lat, lon: -96, cause: "wind", wind_mph: 40 })],
      });
    });
    const zoom = 4;
    const across = (512 * 2 ** zoom) / 360;
    for (const [lon] of Object.values(placeLetters(plan({}, roads), zoom))) {
      expect(Math.abs(lon + 96) * across).toBeGreaterThan(60);
    }
  });
});
