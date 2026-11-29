import { Marker, type GeoJSONSource, type Map as MapLibreMap, type Popup } from "maplibre-gl";
import { createEstablishmentMarker } from "./establishment-marker";
import type { MapEstablishment } from "./useEstablishmentMapPopup";

export const TYPE_COLORS: Record<string, string> = {
  pharmacy: "#0f766e",
  wholesaler: "#d97706",
  importer: "#7c3aed",
  factory: "#15803d",
  hospital: "#dc2626",
  clinic: "#2563eb",
};

// At block level (or closer) show every establishment individually.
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

type MarkerEntry = {
  marker: Marker;
  row?: MapEstablishment;
  clusterId?: number;
  coordinates?: [number, number];
};

/** MapLibre owns positioning, hit targets and clustering for every marker. */
export function createEstablishmentMarkers(map: MapLibreMap, onError: (error: unknown) => void) {
  const source = map.getSource("establishments") as GeoJSONSource;
  const markers = new Map<string, MarkerEntry>();
  let rowsById = new Map<string, MapEstablishment>();
  let buildPopup: BuildPopup;
  let activePopup: Popup | null = null;
  let disposed = false;
  let revision = 0;
  let ready = false;
  // A search result is opened once its marker exists in the source.
  let pendingPopupId: string | null = null;

  const openPendingPopup = () => {
    if (!pendingPopupId) return;
    for (const { marker, row } of markers.values()) {
      if (row?.id !== pendingPopupId) continue;
      const popup = marker.getPopup();
      if (popup && !popup.isOpen()) marker.togglePopup();
      pendingPopupId = null;
      return;
    }
  };

  /**
   * Sync markers with the features MapLibre currently has loaded. Pruning is
   * skipped while the map is moving because querySourceFeatures only reports
   * loaded tiles — pruning mid-pan removed clusters that were still on screen
   * and made them blink. Only add during movement, prune once it settles.
   */
  const update = (prune: boolean) => {
    if (!ready || disposed || !map.isSourceLoaded("establishments")) return;
    const visible = new Set<string>();
    // Source tiles can return the same feature more than once. Reuse one marker
    // per establishment/cluster and remove markers no longer in loaded tiles.
    for (const feature of map.querySourceFeatures("establishments")) {
      if (feature.geometry.type !== "Point") continue;
      const properties = feature.properties;
      const cluster = Boolean(properties.cluster);
      if (cluster && map.getZoom() >= UNCLUSTERED_ZOOM) continue;
      const coordinates = feature.geometry.coordinates as [number, number];
      // Cluster IDs are regenerated on every source refresh, so key clusters by
      // their position to reuse the same circle instead of re-adding it.
      const key = cluster
        ? `cluster:${coordinates[0].toFixed(3)}:${coordinates[1].toFixed(3)}`
        : `point:${properties.id}`;
      if (visible.has(key)) continue;
      const row = rowsById.get(String(properties.id));
      if (!cluster && !row) continue;
      visible.add(key);
      const existing = markers.get(key);
      if (cluster) {
        if (existing) {
          existing.clusterId = Number(properties.cluster_id);
          existing.coordinates = coordinates;
          const element = existing.marker.getElement();
          const count = String(properties.point_count_abbreviated);
          if (element.textContent !== count) element.textContent = count;
          element.setAttribute("aria-label", String(properties.point_count));
          continue;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "establishments-map-cluster";
        button.textContent = String(properties.point_count_abbreviated);
        button.setAttribute("aria-label", String(properties.point_count));
        const entry: MarkerEntry = {
          marker: new Marker({ element: button }),
          clusterId: Number(properties.cluster_id),
          coordinates,
        };
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          const clickedRevision = revision;
          if (entry.clusterId === undefined) return;
          void source
            .getClusterExpansionZoom(entry.clusterId)
            .then((zoom) => {
              if (!disposed && revision === clickedRevision)
                map.easeTo({ center: entry.coordinates ?? coordinates, zoom });
            })
            .catch((error: unknown) => {
              if (!disposed && revision === clickedRevision) onError(error);
            });
        });
        entry.marker.setLngLat(coordinates).addTo(map);
        markers.set(key, entry);
        continue;
      }
      if (existing) continue;
      const popup = buildPopup(row!);
      popup.on("open", () => {
        if (activePopup !== popup) activePopup?.remove();
        activePopup = popup;
      });
      keepPopupInView(map, popup);
      const marker = new Marker({
        element: createEstablishmentMarker(row!.kind, row!.name),
        anchor: "bottom",
      })
        .setPopup(popup)
        .setLngLat(coordinates)
        .addTo(map);
      markers.set(key, { marker, row });
    }
    openPendingPopup();
    if (!prune) return;
    for (const [key, entry] of markers) {
      if (!visible.has(key)) {
        entry.marker.remove();
        markers.delete(key);
      }
    }
  };

  const onSourceData = (event: unknown) => {
    const sourceId = (event as { sourceId?: string } | null)?.sourceId;
    if (sourceId === "establishments") update(false);
  };
  const settle = () => update(true);
  map.on("data", onSourceData);
  map.on("moveend", settle);
  map.on("idle", settle);

  return {
    setRows(rows: MapEstablishment[], nextBuildPopup: BuildPopup, openFor?: string) {
      if (disposed) return;
      const currentRevision = ++revision;
      const popupChanged = buildPopup !== nextBuildPopup;
      buildPopup = nextBuildPopup;
      rowsById = new Map(rows.map((row) => [row.id, row]));
      ready = false;
      pendingPopupId = openFor ?? null;
      for (const [key, entry] of markers) {
        const { marker, row } = entry;
        // Clusters follow the source revision; point markers follow their row.
        if (!row) continue;
        const nextRow = rowsById.get(row.id);
        // Unchanged point markers retain their open popup across viewport
        // fetches and source updates.
        if (!nextRow || popupChanged || JSON.stringify(row) !== JSON.stringify(nextRow)) {
          marker.remove();
          markers.delete(key);
        }
      }
      void source
        .setData({
          type: "FeatureCollection",
          features: rows.map((row) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [row.longitude, row.latitude] },
            properties: { id: row.id },
          })),
        })
        .then(() => {
          if (disposed || revision !== currentRevision) return;
          ready = true;
          onError(null);
          update(true);
        })
        .catch((error: unknown) => {
          if (!disposed && revision === currentRevision) onError(error);
        });
    },
    remove() {
      disposed = true;
      map.off("data", onSourceData);
      map.off("moveend", settle);
      map.off("idle", settle);
      activePopup?.remove();
      markers.forEach(({ marker }) => marker.remove());
      markers.clear();
    },
  };
}
