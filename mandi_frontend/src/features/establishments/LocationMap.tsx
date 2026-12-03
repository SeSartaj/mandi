import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Map, Marker, NavigationControl, type GeoJSONSource } from "maplibre-gl";
import { LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useApiQuery } from "@/features/shared/api";
import { useEstablishmentMapPopup, type MapEstablishment } from "./useEstablishmentMapPopup";
import { createEstablishmentMarker } from "./establishment-marker";
import { keepPopupInView } from "./map-markers";
import type { AddressFieldValue } from "./address";
import { useParams } from "react-router";
import { followMapTheme, getMapStyle } from "@/lib/map-theme";
import "@/lib/maplibre";

const ESTABLISHMENT_ZOOM = 17;
const ACCURACY_SOURCE_ID = "submission-accuracy";
const ACCURACY_LAYER_ID = "submission-accuracy-fill";

type AccuracyFeature = {
  type: "Feature";
  properties: Record<string, never>;
  geometry: { type: "Polygon"; coordinates: number[][][] };
};

function accuracyFeature(latitude: number, longitude: number, radiusMeters: number): AccuracyFeature {
  const earthRadiusMeters = 6_371_008.8;
  const angularDistance = radiusMeters / earthRadiusMeters;
  const centerLatitude = (latitude * Math.PI) / 180;
  const centerLongitude = (longitude * Math.PI) / 180;
  const ring: number[][] = [];

  for (let index = 0; index <= 64; index += 1) {
    const bearing = (index / 64) * 2 * Math.PI;
    const pointLatitude = Math.asin(
      Math.sin(centerLatitude) * Math.cos(angularDistance) +
        Math.cos(centerLatitude) * Math.sin(angularDistance) * Math.cos(bearing),
    );
    const pointLongitude = centerLongitude + Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(centerLatitude),
      Math.cos(angularDistance) - Math.sin(centerLatitude) * Math.sin(pointLatitude),
    );
    ring.push([(pointLongitude * 180) / Math.PI, (pointLatitude * 180) / Math.PI]);
  }

  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

export default function LocationMap({
  latitude,
  longitude,
  name,
  address,
  kind,
  area,
  submissionLocation = false,
  accuracyMeters,
}: {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string | null;
  kind?: string;
  area?: AddressFieldValue;
  submissionLocation?: boolean;
  accuracyMeters?: number | null;
}) {
  const { t } = useTranslation();
  const { id } = useParams();
  const nearby = useApiQuery<{ results: MapEstablishment[]; count: number }>(
    ["nearby-establishments"],
    "/establishments/nearby/",
    { latitude, longitude },
  );
  const mapRef = useRef<Map | null>(null);
  const currentMarkerRef = useRef<Marker | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const buildPopup = useEstablishmentMapPopup();
  useEffect(() => {
    if (!container.current) return;
    let map: Map | undefined;
    let observer: ResizeObserver | undefined;
    let stopFollowingTheme: (() => void) | undefined;
    let updateAccuracyCircle: (() => void) | undefined;
    try {
      map = new Map({
        container: container.current,
        center: [longitude, latitude],
        zoom: ESTABLISHMENT_ZOOM,
        scrollZoom: false,
        attributionControl: false,
        style: getMapStyle(),
      });
      mapRef.current = map;
      stopFollowingTheme = followMapTheme(map);
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      updateAccuracyCircle = () => {
        if (
          !submissionLocation ||
          accuracyMeters == null ||
          !Number.isFinite(accuracyMeters) ||
          accuracyMeters <= 0 ||
          !map?.isStyleLoaded()
        )
          return;
        const data = accuracyFeature(latitude, longitude, accuracyMeters);
        const source = map.getSource(ACCURACY_SOURCE_ID) as GeoJSONSource | undefined;
        if (source) {
          source.setData(data);
        } else {
          map.addSource(ACCURACY_SOURCE_ID, { type: "geojson", data });
        }
        if (!map.getLayer(ACCURACY_LAYER_ID)) {
          map.addLayer({
            id: ACCURACY_LAYER_ID,
            type: "fill",
            source: ACCURACY_SOURCE_ID,
            paint: {
              "fill-color": "#dc2626",
              "fill-opacity": 0.18,
              "fill-outline-color": "#b91c1c",
            },
          });
        }
      };
      map.on("style.load", updateAccuracyCircle);
      if (map.isStyleLoaded()) updateAccuracyCircle();
      observer = new ResizeObserver(() => map?.resize());
      observer.observe(container.current);
    } catch {
      // Keep the map card unobstructed if the map library cannot initialize.
    }
    return () => {
      stopFollowingTheme?.();
      observer?.disconnect();
      if (updateAccuracyCircle) map?.off("style.load", updateAccuracyCircle);
      currentMarkerRef.current = null;
      mapRef.current = null;
      map?.remove();
    };
  }, [accuracyMeters, latitude, longitude, submissionLocation]);
  const currentRow = submissionLocation
    ? undefined
    : nearby.data?.results.find((row) => row.id === id);
  const currentKind = currentRow?.kind ?? kind ?? "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const marker = submissionLocation
      ? new Marker({ color: "#dc2626", scale: 0.8 })
          .setLngLat([longitude, latitude])
          .addTo(map)
      : new Marker({
          element: createEstablishmentMarker(currentKind, "", true),
          anchor: "bottom",
        })
          .setLngLat([longitude, latitude])
          .addTo(map);
    currentMarkerRef.current = marker;
    marker.getElement().style.zIndex = "10";
    return () => {
      currentMarkerRef.current = null;
      marker.remove();
    };
  }, [currentKind, latitude, longitude, submissionLocation]);
  useEffect(() => {
    const marker = currentMarkerRef.current;
    const map = mapRef.current;
    if (!marker || !map) return;
    const label = currentRow?.name || name || t("Establishment");
    marker.getElement().setAttribute("aria-label", label);
    marker.getElement().title = label;
    if (currentRow) {
      const popup = buildPopup({ ...currentRow, href: undefined });
      keepPopupInView(map, popup);
      marker.setPopup(popup);
    } else if (name || address) {
      const popup = buildPopup({ name: name || t("Establishment"), address, kind, area });
      keepPopupInView(map, popup);
      marker.setPopup(popup);
    } else {
      marker.setPopup(null);
    }
  }, [address, area, buildPopup, currentKind, currentRow, kind, latitude, longitude, name, t]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = (nearby.data?.results ?? [])
      .filter((row) => submissionLocation || row.id !== id)
      .map((row) => {
        const popup = buildPopup({
          ...row,
          href: `/establishments/${encodeURIComponent(row.id)}`,
        });
        keepPopupInView(map, popup);
        const marker = new Marker({
          element: createEstablishmentMarker(row.kind, row.name),
          anchor: "bottom",
        })
          .setLngLat([row.longitude, row.latitude])
          .setPopup(popup)
          .addTo(map);
        const element = marker.getElement();
        element.style.zIndex = "1";
        element.setAttribute("aria-label", row.name);
        return marker;
      });
    return () => markers.forEach((marker) => marker.remove());
  }, [nearby.data, id, latitude, longitude, buildPopup, submissionLocation]);
  return (
    <div className="relative h-full w-full">
      <div
        ref={container}
        role="region"
        aria-label={t("Establishment location")}
        className="h-full w-full overflow-hidden"
        dir="ltr"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="absolute end-3 bottom-3 z-10 shadow-sm"
        aria-label={t("Re-center on establishment")}
        title={t("Re-center on establishment")}
        onClick={() =>
          mapRef.current?.flyTo({
            center: [longitude, latitude],
            zoom: ESTABLISHMENT_ZOOM,
            bearing: 0,
            pitch: 0,
            duration: 650,
          })
        }
      >
        <LocateFixed className="size-4" aria-hidden="true" />
        {t("Re-center")}
      </Button>
    </div>
  );
}
