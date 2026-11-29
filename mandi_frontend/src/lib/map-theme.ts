import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { getResolvedTheme, useThemeStore } from "@/store/theme";

/** Keep the familiar OSM streets in light mode; use native dark cartography at night. */
export function getMapStyle(theme = getResolvedTheme()): StyleSpecification | string {
  if (theme === "dark") return "https://tiles.openfreemap.org/styles/dark";
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
      },
    },
    layers: [{ id: "osm", type: "raster", source: "osm" }],
  };
}

/** Switching styles keeps the map instance, camera, controls and DOM markers. */
export function followMapTheme(map: MapLibreMap, beforeChange?: () => void) {
  return useThemeStore.subscribe((state, previous) => {
    if (state.resolvedTheme === previous.resolvedTheme) return;
    beforeChange?.();
    map.setStyle(getMapStyle(state.resolvedTheme));
  });
}
