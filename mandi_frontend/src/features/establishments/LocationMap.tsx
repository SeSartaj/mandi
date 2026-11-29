import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Map, Marker, NavigationControl } from "maplibre-gl";
import { useApiQuery } from "@/features/shared/api";
import { useEstablishmentMapPopup, type MapEstablishment } from "./useEstablishmentMapPopup";
import { createEstablishmentMarker } from "./establishment-marker";
import { keepPopupInView } from "./map-markers";
import type { AddressFieldValue } from "./address";
import { useParams } from "react-router";
import { followMapTheme, getMapStyle } from "@/lib/map-theme";
import "@/lib/maplibre";

export default function LocationMap({
  latitude,
  longitude,
  name,
  address,
  kind,
  area,
}: {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string | null;
  kind?: string;
  area?: AddressFieldValue;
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
    try {
      map = new Map({
        container: container.current,
        center: [longitude, latitude],
        zoom: 17,
        scrollZoom: false,
        attributionControl: false,
        style: getMapStyle(),
      });
      mapRef.current = map;
      stopFollowingTheme = followMapTheme(map);
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      observer = new ResizeObserver(() => map?.resize());
      observer.observe(container.current);
    } catch {
      // Keep the map card unobstructed if the map library cannot initialize.
    }
    return () => {
      stopFollowingTheme?.();
      observer?.disconnect();
      currentMarkerRef.current = null;
      mapRef.current = null;
      map?.remove();
    };
  }, [latitude, longitude]);
  const currentRow = nearby.data?.results.find((row) => row.id === id);
  const currentKind = currentRow?.kind ?? kind ?? "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const element = createEstablishmentMarker(currentKind, "");
    element.style.zIndex = "5";
    element.setAttribute("data-current-establishment", "true");
    const marker = new Marker({ element, anchor: "bottom" })
      .setLngLat([longitude, latitude])
      .addTo(map);
    currentMarkerRef.current = marker;
    return () => {
      currentMarkerRef.current = null;
      marker.remove();
    };
  }, [currentKind, latitude, longitude]);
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
      .filter((row) => row.id !== id)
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
  }, [nearby.data, id, latitude, longitude, buildPopup]);
  return (
    <div className="h-full w-full">
      <div
        ref={container}
        role="region"
        aria-label={t("Establishment location")}
        className="h-full w-full overflow-hidden"
        dir="ltr"
      />
    </div>
  );
}
