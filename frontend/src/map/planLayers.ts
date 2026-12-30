import type { FeatureCollection, LineString, Point } from "geojson";
import type {
  CanvasSource,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibre,
} from "maplibre-gl";
import { LEVELS, severity, worstCheckpoint } from "../lib/risk";
import { positionAtMile, sliceTrack, stretches } from "../lib/track";
import type { Corridor, Plan, Route, RouteId } from "../types";
import type { HeatmapPainter } from "./heatmap";
import { basemap } from "./style";

const CASING = "#0a1626";
/** The first layer of map names. The heatmap goes under it, so towns stay readable in a storm. */
export const HEATMAP_BELOW = "interstate-names";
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
    HEATMAP_BELOW,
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

interface Box {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

const TILE_PX = 512;
const LETTER = { halfWidth: 17, halfHeight: 17 };

/**
 * Where to put each route's letter: as far as it can be from the other routes, without covering
 * a weather label, a place name or another letter at the zoom the plan opens with.
 */
export function placeLetters(plan: Plan, zoom: number): Record<RouteId, [number, number]> {
  const across = (TILE_PX * 2 ** zoom) / 360;
  const down = across / Math.cos((plan.origin.lat * Math.PI) / 180);
  const point = ([lon, lat]: [number, number]) => ({ x: lon * across, y: -lat * down });

  const taken: Box[] = [plan.origin, plan.destination].flatMap(({ label, lon, lat }) => {
    const { x, y } = point([lon, lat]);
    const name = { x, y: y + 24, halfWidth: 5 * label.split(",")[0].length, halfHeight: 12 };
    return [{ x, y, halfWidth: 17, halfHeight: 17 }, name];
  });
  for (const route of plan.routes) {
    const worst = worstCheckpoint(route);
    if (severity(worst.level) < 2) continue;
    const { x, y } = point([worst.lon, worst.lat]);
    taken.push({ x, y: y - 26, halfWidth: 50, halfHeight: 17 });
  }

  const placed = {} as Record<RouteId, [number, number]>;
  for (const route of plan.routes) {
    const rivals = plan.routes
      .filter((other) => other !== route)
      .flatMap((other) => samples(other, 60).map(point));
    let best: { at: [number, number]; box: Box; score: number } | null = null;
    for (const at of samples(route, 60).slice(4, -4)) {
      const { x, y } = point(at);
      const box = { x, y: y - 22, ...LETTER };
      const nearest = Math.min(...rivals.map((other) => Math.hypot(other.x - x, other.y - y)));
      const score = nearest - 1000 * taken.filter((other) => overlaps(box, other)).length;
      if (!best || score > best.score) best = { at, box, score };
    }
    if (!best) continue;
    placed[route.id] = best.at;
    taken.push(best.box);
  }
  return placed;
}

const overlaps = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < a.halfWidth + b.halfWidth &&
  Math.abs(a.y - b.y) < a.halfHeight + b.halfHeight;

const samples = (route: Route, count: number) =>
  Array.from({ length: count + 1 }, (_, i) =>
    positionAtMile(route.track, (route.length_mi * i) / count),
  );

/** The trip's two ends have their own labels, so the map leaves out its names for them. */
export function hideDuplicateNames(map: MapLibre, plan: Plan) {
  const ends = [plan.origin, plan.destination].map(({ label }) => label.split(",")[0]);
  // The place list says "New York City" where the map says "New York".
  const names = [...ends, ...ends.map((name) => name.replace(/ City$/, ""))];
  const name = ["coalesce", ["get", "name:en"], ["get", "name"]];
  for (const id of ["city-names", "town-names"]) {
    const layer = basemap.layers.find((item) => item.id === id);
    if (!layer || !("filter" in layer) || !map.getLayer(id)) continue;
    const others = ["!", ["in", name, ["literal", names]]];
    map.setFilter(id, ["all", layer.filter, others] as unknown as FilterSpecification);
  }
}
