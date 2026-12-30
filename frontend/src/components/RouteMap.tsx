import {
  Map as MapLibre,
  Marker,
  NavigationControl,
  Popup,
  type PositionAnchor,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { CloudRain, Snowflake, Truck, Wind } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../lib/clock";
import { positionAtTime } from "../lib/track";
import { PHONE, useMedia } from "../lib/useMedia";
import { HeatmapPainter } from "../map/heatmap";
import {
  addPlanLayers,
  hideHeatmap,
  labelPosition,
  planBounds,
  refreshHeatmap,
  selectRoute,
  showHeatmap,
  showRoutes,
} from "../map/planLayers";
import { basemap, OUTLINE_URL, outline } from "../map/style";
import type { Checkpoint, Corridor, Plan, Route, RouteId } from "../types";
import { CheckpointDetails } from "./CheckpointDetails";
import { MapMarker } from "./MapMarker";

// Bundled with the app, so the map does not depend on where its library files end up.
setWorkerUrl(workerUrl);

interface Props {
  plan: Plan | null;
  corridor: Corridor | null;
  selected: RouteId | null;
  onSelect: (id: RouteId) => void;
}

const UNITED_STATES: [[number, number], [number, number]] = [
  [-124.5, 25],
  [-67, 49.2],
];
const REDUCED_MOTION = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function RouteMap({ plan, corridor, selected, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [opened, setOpened] = useState<Checkpoint | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const phone = window.matchMedia(PHONE).matches;
    const instance = new MapLibre({
      container: container.current,
      style: basemap,
      bounds: UNITED_STATES,
      fitBoundsOptions: { padding: 24 },
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      cooperativeGestures: phone,
      minZoom: 2.5,
      maxZoom: 14,
    });
    instance.touchZoomRotate.disableRotation();
    // On a phone two fingers do the zooming, and the sheet would cover the buttons.
    if (!phone) instance.addControl(new NavigationControl({ showCompass: false }), "bottom-right");

    let outlined = false;
    instance.on("error", (event) => {
      const failed = (event as { sourceId?: string }).sourceId === "openmaptiles";
      if (!failed || outlined) return;
      outlined = true;
      showOutline(instance);
    });
    instance.once("styledata", () => {
      addPlanLayers(instance);
      setMap(instance);
    });
    return () => {
      setMap(null);
      instance.remove();
    };
  }, []);

  // A new plan: draw the routes and bring all of them into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selection has its own effect below
  useEffect(() => {
    if (!map || !plan || !selected) return;
    setOpened(null);
    showRoutes(map, plan, selected);
    map.fitBounds(planBounds(plan), {
      padding: viewPadding(map),
      duration: REDUCED_MOTION() ? 0 : 700,
    });
    return () => hideHeatmap(map);
  }, [map, plan]);

  useEffect(() => {
    if (!map || !plan || !selected) return;
    selectRoute(map, plan, selected);
    setOpened(null);
  }, [map, plan, selected]);

  useEffect(() => {
    if (!map || !corridor) return;
    const painter = new HeatmapPainter(corridor);
    painter.paint(clock.hour);
    showHeatmap(map, corridor, painter);
    return clock.subscribe(() => {
      painter.paint(clock.hour);
      refreshHeatmap(map);
    });
  }, [map, corridor]);

  useEffect(() => {
    if (!map || !plan) return;
    const route = plan.routes.find(({ id }) => id === selected);
    const open = (event: { features?: { properties: Record<string, unknown> }[] }) => {
      const index = event.features?.[0]?.properties.index;
      if (typeof index === "number") setOpened(route?.checkpoints[index] ?? null);
    };
    const point = () => {
      map.getCanvas().style.cursor = "pointer";
    };
    const rest = () => {
      map.getCanvas().style.cursor = "";
    };
    const subscriptions = [
      map.on("click", "checkpoints-target", open),
      map.on("mouseenter", "checkpoints-target", point),
      map.on("mouseleave", "checkpoints-target", rest),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe();
    };
  }, [map, plan, selected]);

  const route = plan?.routes.find(({ id }) => id === selected);

  return (
    <div className="map">
      <div ref={container} className="map-canvas" />
      {map && plan && (
        <>
          <PlaceMarker
            map={map}
            label={plan.origin.label}
            at={[plan.origin.lon, plan.origin.lat]}
          />
          <PlaceMarker
            map={map}
            label={plan.destination.label}
            at={[plan.destination.lon, plan.destination.lat]}
          />
          {plan.routes.map((item) => (
            <RouteMarkers
              key={item.id}
              map={map}
              route={item}
              others={plan.routes.filter((other) => other !== item)}
              selected={item.id === selected}
              onSelect={onSelect}
              onOpen={(checkpoint) => {
                onSelect(item.id);
                // Selecting closes any open details, so these open just after.
                requestAnimationFrame(() => setOpened(checkpoint));
              }}
            />
          ))}
          {route && <TruckMarker map={map} route={route} />}
          {opened && (
            <CheckpointPopup map={map} checkpoint={opened} onClose={() => setOpened(null)}>
              <CheckpointDetails checkpoint={opened} loadLb={plan.load_lb} />
            </CheckpointPopup>
          )}
        </>
      )}
    </div>
  );
}

function viewPadding(map: MapLibre) {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  if (width < 760) return { top: 56, right: 40, bottom: 56, left: 40 };
  // The verdict sits over the left of the map, so the routes keep clear of it.
  return {
    top: 88,
    right: 96,
    bottom: Math.min(64, height * 0.12),
    left: width > 1000 ? 420 : 340,
  };
}

async function showOutline(map: MapLibre) {
  const data = await fetch(OUTLINE_URL).then((response) => response.json());
  if (map.getSource("outline")) return;
  map.setPaintProperty("land", "background-color", outline.water);
  map.addSource("outline", { type: "geojson", data });
  const below = map.getLayer("heatmap") ? "heatmap" : "routes-casing";
  map.addLayer(
    {
      id: "outline-land",
      type: "fill",
      source: "outline",
      filter: ["==", ["get", "kind"], "land"],
      paint: { "fill-color": outline.land },
    },
    below,
  );
  map.addLayer(
    {
      id: "outline-borders",
      type: "line",
      source: "outline",
      filter: ["==", ["get", "kind"], "border"],
      paint: { "line-color": outline.border },
    },
    below,
  );
}

function PlaceMarker({ map, label, at }: { map: MapLibre; label: string; at: [number, number] }) {
  return (
    <MapMarker map={map} at={at} className="place-marker">
      <span className="place-dot" />
      <span className="place-name">{label.split(",")[0]}</span>
    </MapMarker>
  );
}

const SEVERITY = { low: 0, moderate: 1, high: 2, severe: 3, no_travel: 4, unknown: -1 };

/** The checkpoint that explains a route best: its worst level, and the strongest reading there. */
function worstCheckpoint(route: Route): Checkpoint {
  const strength = (c: Checkpoint) =>
    SEVERITY[c.level] * 1000 +
    (c.cause === "wind"
      ? (c.wind_mph ?? 0)
      : c.cause === "snow"
        ? (c.snow_in_hr ?? 0) * 10
        : (c.rain_in_hr ?? 0) * 40);
  return route.checkpoints.reduce((a, b) => (strength(b) > strength(a) ? b : a));
}

function RouteMarkers({
  map,
  route,
  others,
  selected,
  onSelect,
  onOpen,
}: {
  map: MapLibre;
  route: Route;
  others: Route[];
  selected: boolean;
  onSelect: (id: RouteId) => void;
  onOpen: (checkpoint: Checkpoint) => void;
}) {
  const phone = useMedia(PHONE);
  const worst = worstCheckpoint(route);
  // A small screen has room for the chosen route's reading, and for any route that is blocked.
  const showChip = SEVERITY[worst.level] >= 2 && (!phone || selected || route.blocked);
  const at = labelPosition(route, others, worst.mile);
  const reading =
    worst.cause === "wind"
      ? { Icon: Wind, text: `${Math.round(worst.wind_mph ?? 0)} mph` }
      : worst.cause === "snow"
        ? { Icon: Snowflake, text: `${worst.snow_in_hr?.toFixed(1)} in/hr` }
        : { Icon: CloudRain, text: `${worst.rain_in_hr} in/hr` };
  return (
    <>
      <MapMarker map={map} at={at} offset={[0, -22]}>
        <button
          type="button"
          className="route-letter"
          aria-pressed={selected}
          aria-label={`Show Route ${route.id}`}
          onClick={() => onSelect(route.id)}
        >
          {route.id}
        </button>
      </MapMarker>
      {showChip && (
        <MapMarker map={map} at={[worst.lon, worst.lat]} anchor="bottom" offset={[0, -10]}>
          <button
            type="button"
            className={`weather-chip risk-${worst.level}`}
            aria-label={`Route ${route.id}: ${reading.text} near ${worst.near.label}. Show details.`}
            onClick={() => onOpen(worst)}
          >
            <reading.Icon size={15} strokeWidth={2.4} aria-hidden />
            {reading.text}
          </button>
        </MapMarker>
      )}
    </>
  );
}

/** Follows the forecast hour. It moves by itself, without re-rendering anything. */
function TruckMarker({ map, route }: { map: MapLibre; route: Route }) {
  const [element] = useState(() => document.createElement("div"));
  useEffect(() => {
    element.className = "truck-marker";
    const place = () => positionAtTime(route.track, clock.hour * 3600);
    const marker = new Marker({ element }).setLngLat(place()).addTo(map);
    const stop = clock.subscribe(() => marker.setLngLat(place()));
    return () => {
      stop();
      marker.remove();
    };
  }, [map, route, element]);
  return createPortal(<Truck size={17} strokeWidth={2.2} aria-hidden />, element);
}

function CheckpointPopup({
  map,
  checkpoint,
  onClose,
  children,
}: {
  map: MapLibre;
  checkpoint: Checkpoint;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [element] = useState(() => document.createElement("div"));
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const at: [number, number] = [checkpoint.lon, checkpoint.lat];
    const popup = new Popup({
      anchor: popupSide(map, at),
      offset: 14,
      maxWidth: "300px",
      focusAfterOpen: false,
    })
      .setLngLat(at)
      .setDOMContent(element)
      .addTo(map);
    bringIntoView(map, popup.getElement());
    const { unsubscribe } = popup.on("close", () => close.current());
    return () => {
      unsubscribe();
      popup.remove();
    };
  }, [map, checkpoint, element]);
  return createPortal(children, element);
}

/** Beside the point on a wide map, so the road stays visible. A phone has no room for that. */
function popupSide(map: MapLibre, at: [number, number]): PositionAnchor {
  const { x, y } = map.project(at);
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  if (width < 760) return y > height / 2 ? "bottom" : "top";
  return x + 330 < width ? "left" : "right";
}

/** Moves the map just enough to show the whole popup. */
function bringIntoView(map: MapLibre, popup: HTMLElement) {
  const margin = 12;
  const frame = map.getContainer().getBoundingClientRect();
  const box = popup.getBoundingClientRect();
  const past = (low: number, high: number, start: number, end: number) =>
    low < start + margin ? low - start - margin : Math.max(0, high - end + margin);
  const x = past(box.left, box.right, frame.left, frame.right);
  const y = past(box.top, box.bottom, frame.top, frame.bottom);
  if (x || y) map.panBy([x, y], { duration: REDUCED_MOTION() ? 0 : 250 });
}
