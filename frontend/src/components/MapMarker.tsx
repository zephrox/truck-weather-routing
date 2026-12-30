import { type Map as MapLibre, Marker, type PositionAnchor } from "maplibre-gl";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface Props {
  map: MapLibre;
  at: [number, number];
  anchor?: PositionAnchor;
  offset?: [number, number];
  className?: string;
  children: ReactNode;
}

/** A React element pinned to a place on the map. */
export function MapMarker({ map, at, anchor = "center", offset, className = "", children }: Props) {
  const [element] = useState(() => document.createElement("div"));
  const [lon, lat] = at;
  const [x, y] = offset ?? [0, 0];
  useEffect(() => {
    if (className) element.classList.add(className);
    const marker = new Marker({ element, anchor, offset: [x, y] }).setLngLat([lon, lat]).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, element, anchor, className, lon, lat, x, y]);
  return createPortal(children, element);
}
