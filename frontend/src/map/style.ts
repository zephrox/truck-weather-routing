import type { StyleSpecification } from "maplibre-gl";

const TILES = "https://tiles.openfreemap.org";
const LAND = "#15293f";
const WATER = "#0b1a2b";
const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];

/** A quiet navy basemap. Interstates stay readable, because that is what a driver looks for. */
export const basemap: StyleSpecification = {
  version: 8,
  glyphs: `${TILES}/fonts/{fontstack}/{range}.pbf`,
  sources: {
    openmaptiles: { type: "vector", url: `${TILES}/planet` },
  },
  layers: [
    { id: "land", type: "background", paint: { "background-color": LAND } },
    {
      id: "water",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "water",
      paint: { "fill-color": WATER },
    },
    {
      id: "roads",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 7,
      filter: ["in", ["get", "class"], ["literal", ["primary", "secondary"]]],
      paint: {
        "line-color": "#25405a",
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 7, 0.4, 14, 5],
      },
    },
    {
      id: "highways",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 4,
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk"]]],
      paint: {
        "line-color": ["match", ["get", "class"], "motorway", "#35546f", "#2a4660"],
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 4, 0.6, 8, 1.8, 14, 9],
      },
    },
    {
      id: "state-borders",
      type: "line",
      source: "openmaptiles",
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": "#3a5672", "line-width": 1 },
    },
    {
      id: "country-borders",
      type: "line",
      source: "openmaptiles",
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": "#5b7a97", "line-width": 1.4 },
    },
    {
      id: "interstate-names",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "transportation_name",
      minzoom: 6,
      filter: ["==", ["get", "network"], "us-interstate"],
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 420,
        "text-rotation-alignment": "viewport",
        "text-field": ["concat", "I-", ["get", "ref"]],
        "text-font": BOLD,
        "text-size": 11,
      },
      paint: { "text-color": "#a9bccd", "text-halo-color": LAND, "text-halo-width": 2 },
    },
    {
      id: "town-names",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "place",
      minzoom: 8,
      filter: ["==", ["get", "class"], "town"],
      layout: {
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
        "text-font": REGULAR,
        "text-size": 12,
      },
      paint: { "text-color": "#a9bccd", "text-halo-color": LAND, "text-halo-width": 1.5 },
    },
    {
      id: "city-names",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "place",
      minzoom: 3.5,
      filter: [
        "all",
        ["==", ["get", "class"], "city"],
        ["<=", ["get", "rank"], ["step", ["zoom"], 5, 5, 7, 6, 10, 8, 30]],
      ],
      layout: {
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
        "text-font": REGULAR,
        "text-size": ["interpolate", ["linear"], ["zoom"], 4, 12, 10, 16],
        "text-padding": 6,
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": "#c5d3df", "text-halo-color": LAND, "text-halo-width": 1.8 },
    },
  ],
};

/** Shown when the tile service cannot be reached: a plain outline, so routes keep their context. */
export const OUTLINE_URL = "/us-outline.json";
export const outline = { land: LAND, water: WATER, border: "#3a5672" };
