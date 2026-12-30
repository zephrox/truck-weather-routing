import type { FeatureCollection, LineString, Point } from "geojson";
import type { CanvasSource, GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import { LEVELS } from "../lib/risk";
import { positionAtMile, sliceTrack, stretches } from "../lib/track";
import type { Corridor, Plan, Route, RouteId } from "../types";
import type { HeatmapPainter } from "./heatmap";

const CASING = "#0a1626";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

const levelColors = [
  "match",
  ["get", "level"],
  ...LEVELS.flatMap(({ id, color }) => [id, color]),
  "#8496a8",
] as unknown as string;

/** Adds the empty route and checkpoint layers once. Later updates only swap their data. */
export function addPlanLayers(map: MapLibre) {
  map.addSource("routes", { type: "geojson", data: EMPTY });
  map.addSource("checkpoints", { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "routes-casing",
    type: "line",
    source: "routes",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": CASING, "line-width": 7 },
  });
  map.addLayer({
    id: "routes-risk",
    type: "line",
    source: "routes",
    layout: { "line-join": "round" },
    paint: { "line-color": levelColors, "line-width": 3 },
  });
  map.addLayer({
    id: "checkpoints",
    type: "circle",
    source: "checkpoints",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 2.4, 7, 5, 10, 7],
      "circle-color": CASING,
      "circle-stroke-color": levelColors,
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 4, 1, 7, 2.5],
    },
  });
  // A wide invisible target, so a small dot is easy to press with a thumb.
  map.addLayer({
    id: "checkpoints-target",
    type: "circle",
    source: "checkpoints",
    paint: { "circle-radius": 14, "circle-opacity": 0 },
  });
}

export function showRoutes(map: MapLibre, plan: Plan, selected: RouteId) {
  const features = plan.routes.flatMap((route) =>
    stretches(route).map((stretch) => ({
      type: "Feature" as const,
      properties: { route: route.id, level: stretch.level },
      geometry: {
        type: "LineString" as const,
        coordinates: sliceTrack(route.track, stretch.startMile, stretch.endMile),
      },
    })),
  );
  const lines: FeatureCollection<LineString> = { type: "FeatureCollection", features };
  (map.getSource("routes") as GeoJSONSource).setData(lines);
  selectRoute(map, plan, selected);
}

export function selectRoute(map: MapLibre, plan: Plan, selected: RouteId) {
  const isSelected = ["==", ["get", "route"], selected];
  const pick = (yes: number, no: number) => ["case", isSelected, yes, no] as unknown as number;
  map.setLayoutProperty("routes-casing", "line-sort-key", pick(1, 0));
  map.setLayoutProperty("routes-risk", "line-sort-key", pick(1, 0));
  map.setPaintProperty("routes-casing", "line-width", pick(12, 6));
  map.setPaintProperty("routes-risk", "line-width", pick(7, 3));

  const route = plan.routes.find(({ id }) => id === selected);
  const points: FeatureCollection<Point> = {
    type: "FeatureCollection",
    features: (route?.checkpoints ?? []).map((checkpoint, index) => ({
      type: "Feature",
      properties: { index, level: checkpoint.level },
      geometry: { type: "Point", coordinates: [checkpoint.lon, checkpoint.lat] },
    })),
  };
  (map.getSource("checkpoints") as GeoJSONSource).setData(points);
}

export function showHeatmap(map: MapLibre, corridor: Corridor, painter: HeatmapPainter) {
  hideHeatmap(map);
  const [west, south, east, north] = corridor.bounds;
  map.addSource("heatmap", {
    type: "canvas",
    canvas: painter.canvas,
    animate: false,
    coordinates: [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ],
  });
  map.addLayer(
    {
      id: "heatmap",
      type: "raster",
      source: "heatmap",
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0 },
    },
    "routes-casing",
  );
}

export function hideHeatmap(map: MapLibre) {
  if (map.getLayer("heatmap")) map.removeLayer("heatmap");
  if (map.getSource("heatmap")) map.removeSource("heatmap");
}

/** Copies the canvas to the map once. Playing and pausing uploads exactly one frame. */
export function refreshHeatmap(map: MapLibre) {
  const source = map.getSource("heatmap") as CanvasSource | undefined;
  if (!source) return;
  source.play();
  source.pause();
  map.triggerRepaint();
}

export function planBounds(plan: Plan): [[number, number], [number, number]] {
  const points = plan.routes.flatMap((route) => route.track.coordinates);
  const lons = points.map(([lon]) => lon);
  const lats = points.map(([, lat]) => lat);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}

/** Where to put a route's letter: the spot furthest from the other routes and from its chip. */
export function labelPosition(route: Route, others: Route[], avoidMile: number): [number, number] {
  const rivals = others.flatMap((other) => samples(other, 40));
  const candidates = samples(route, 30).filter(
    ({ mile }) =>
      mile > route.length_mi * 0.08 &&
      mile < route.length_mi * 0.92 &&
      Math.abs(mile - avoidMile) > route.length_mi * 0.12,
  );
  let best = candidates[0];
  let furthest = -1;
  for (const candidate of candidates) {
    let nearest = Number.POSITIVE_INFINITY;
    for (const { at } of rivals) {
      nearest = Math.min(
        nearest,
        Math.hypot(at[0] - candidate.at[0], (at[1] - candidate.at[1]) * 1.3),
      );
    }
    if (nearest > furthest) {
      furthest = nearest;
      best = candidate;
    }
  }
  return best.at;
}

function samples(route: Route, count: number) {
  return Array.from({ length: count + 1 }, (_, i) => {
    const mile = (route.length_mi * i) / count;
    return { mile, at: positionAtMile(route.track, mile) };
  });
}
