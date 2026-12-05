import { Marker, type Map as MapLibreMap, type Popup } from "maplibre-gl";
import { createEstablishmentMarker, setEstablishmentMarkerSelected } from "./establishment-marker";
import type { MapEstablishment } from "./useEstablishmentMapPopup";

export const TYPE_COLORS: Record<string, string> = {
  pharmacy: "#0f766e",
  wholesaler: "#d97706",
  importer: "#7c3aed",
  factory: "#15803d",
  hospital: "#dc2626",
  clinic: "#2563eb",
};

// Prefer individual establishment pins from block level onward.
export const UNCLUSTERED_ZOOM = 13;

type BuildPopup = (row: MapEstablishment) => Popup;

const POPUP_MARGIN = 10;

/**
 * Keep an opened popup inside its map card. Popups sit close to the marker and
 * the profile map is short, so without this the panel can be clipped by the
 * map frame. `panBy` moves the content by the offset, so the correction is
 * passed through unchanged and clamped to the map height.
 */
export function keepPopupInView(map: MapLibreMap, popup: Popup) {
  popup.on("open", () => {
    requestAnimationFrame(() => {
      if (!popup.isOpen()) return;
      const element = popup.getElement();
      if (!element) return;
      const box = element.getBoundingClientRect();
      const frame = map.getContainer().getBoundingClientRect();
      const bottomLimit = frame.bottom - POPUP_MARGIN;
      const topLimit = frame.top + POPUP_MARGIN;
      let shift = 0;
      if (box.bottom > bottomLimit) shift = box.bottom - bottomLimit;
      else if (box.top < topLimit) shift = box.top - topLimit;
      if (Math.abs(shift) < 2) return;
      map.panBy([0, shift], { duration: 220 });
    });
  });
}

export type MapCluster = {
  id: string;
  count: number;
  longitude: number;
  latitude: number;
  west: number;
  south: number;
  east: number;
  north: number;
};

type PointEntry = { marker: Marker; row: MapEstablishment; togglePopup: () => void };
type ClusterEntry = { marker: Marker; cluster: MapCluster };
const MAX_MAP_ZOOM = 22;

/** Render the server's complete viewport summary without reclustering counts. */
export function createEstablishmentMarkers(map: MapLibreMap, onError: (error: unknown) => void) {
  const points = new Map<string, PointEntry>();
  const clusters = new Map<string, ClusterEntry>();
  let buildPopup: BuildPopup;
  let activePopup: Popup | null = null;
  let activeId: string | null = null;
  let focusedId: string | null = null;
  let disposed = false;

  const select = () => {
    for (const { marker, row } of points.values()) {
      setEstablishmentMarkerSelected(marker.getElement(), row.id === (activeId ?? focusedId));
    }
  };

  return {
    setRows(
      rows: MapEstablishment[],
      nextBuildPopup: BuildPopup,
      openFor?: string,
      areas: MapCluster[] = [],
    ) {
      if (disposed) return;
      try {
        let openId = (openFor ?? null) !== focusedId ? (openFor ?? null) : null;
        focusedId = openFor ?? null;
        const popupChanged = buildPopup !== nextBuildPopup;
        buildPopup = nextBuildPopup;
        const rowsById = new Map(rows.map((row) => [row.id, row]));
        for (const [id, entry] of points) {
          const nextRow = rowsById.get(id);
          if (
            !nextRow ||
            popupChanged ||
            (entry.row !== nextRow && JSON.stringify(entry.row) !== JSON.stringify(nextRow))
          ) {
            if (nextRow && activeId === id && activePopup?.isOpen()) openId ??= id;
            entry.marker.remove();
            points.delete(id);
          }
        }
        for (const row of rows) {
          if (points.has(row.id)) continue;
          const element = createEstablishmentMarker(row.kind, row.name);
          const marker = new Marker({
            element,
            anchor: "bottom",
          })
            .setLngLat([row.longitude, row.latitude])
            .addTo(map);
          // Most pins are never opened. Defer popup objects, address formatting
          // and content allocation until a click or a focused search result.
          const togglePopup = () => {
            if (disposed || points.get(row.id)?.marker !== marker) return;
            if (!marker.getPopup()) {
              const popup = buildPopup(row);
              popup.on("open", () => {
                if (activePopup !== popup) activePopup?.remove();
                activePopup = popup;
                activeId = row.id;
                select();
              });
              popup.on("close", () => {
                if (activePopup === popup) {
                  activePopup = null;
                  activeId = null;
                  select();
                }
              });
              keepPopupInView(map, popup);
              marker.setPopup(popup);
            }
            marker.togglePopup();
          };
          element.addEventListener("click", (event) => {
            event.stopPropagation();
            try {
              togglePopup();
              onError(null);
            } catch (error) {
              onError(error);
            }
          });
          points.set(row.id, { marker, row, togglePopup });
        }

        const areaIds = new Set(areas.map((area) => area.id));
        for (const [id, entry] of clusters) {
          if (!areaIds.has(id)) {
            entry.marker.remove();
            clusters.delete(id);
          }
        }
        for (const area of areas) {
          let entry = clusters.get(area.id);
          if (!entry) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "establishments-map-cluster";
            const created: ClusterEntry = {
              marker: new Marker({ element: button }),
              cluster: area,
            };
            button.addEventListener("click", (event) => {
              event.stopPropagation();
              if (disposed || clusters.get(created.cluster.id) !== created) return;
              const area = created.cluster;
              if (area.west === area.east && area.south === area.north) {
                map.easeTo({
                  center: [area.longitude, area.latitude],
                  zoom: Math.min(MAX_MAP_ZOOM, Math.max(UNCLUSTERED_ZOOM, map.getZoom() + 2)),
                });
              } else {
                map.fitBounds(
                  [
                    [area.west, area.south],
                    [area.east, area.north],
                  ],
                  {
                    padding: 64,
                    maxZoom: MAX_MAP_ZOOM,
                  },
                );
              }
            });
            clusters.set(area.id, created);
            entry = created;
            entry.marker.setLngLat([area.longitude, area.latitude]).addTo(map);
          }
          entry.cluster = area;
          entry.marker.setLngLat([area.longitude, area.latitude]);
          const element = entry.marker.getElement();
          // Keep the full number: abbreviated labels obscure whether totals agree.
          element.textContent = String(area.count);
          element.setAttribute("aria-label", String(area.count));
          // Fit the complete count inside a fixed circle without layout reads.
          const digits = String(area.count).length;
          element.style.fontSize = `${Math.min(13, 48 / digits)}px`;
        }
        if (openId) {
          const entry = points.get(openId);
          if (entry && !entry.marker.getPopup()?.isOpen()) entry.togglePopup();
        }
        select();
        onError(null);
      } catch (error) {
        onError(error);
      }
    },
    remove() {
      disposed = true;
      activePopup?.remove();
      points.forEach(({ marker }) => marker.remove());
      clusters.forEach(({ marker }) => marker.remove());
      points.clear();
      clusters.clear();
    },
  };
}
