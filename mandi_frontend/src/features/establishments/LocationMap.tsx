import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  AttributionControl,
  Map,
  Marker,
  NavigationControl,
  Popup,
} from "maplibre-gl";
import { useApiQuery } from "@/features/shared/api";
import { useLocationName } from "@/features/establishments/registry";
import {
  formatAddress1,
  localizedAddressValue,
  type AddressFieldValue,
} from "@/features/establishments/address";
import { useParams } from "react-router";
import "maplibre-gl/dist/maplibre-gl.css";

type PopupItem = {
  name: string;
  address?: AddressFieldValue;
  province?: AddressFieldValue;
  province_local?: AddressFieldValue;
  district?: AddressFieldValue;
  district_local?: AddressFieldValue;
  neighborhood?: AddressFieldValue;
  village?: AddressFieldValue;
  house_number?: AddressFieldValue;
  floor?: AddressFieldValue;
  market?: AddressFieldValue;
  landmark?: AddressFieldValue;
  href?: string;
};

type NearbyRow = PopupItem & { id: string; latitude: number; longitude: number };

export default function LocationMap({
  latitude,
  longitude,
  name,
  address,
}: {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const locationName = useLocationName();
  const { id } = useParams();
  const nearby = useApiQuery<{ results: NearbyRow[]; count: number }>(
    ["nearby-establishments"],
    "/establishments/nearby/",
    { latitude, longitude },
  );
  const mapRef = useRef<Map | null>(null);
  const currentMarkerRef = useRef<Marker | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const buildPopup = useCallback(
    (item: PopupItem) => {
      const content = document.createElement("div");
      content.dir = i18n.language === "en" ? "ltr" : "rtl";
      content.className = "w-full min-w-0 space-y-3 text-sm text-slate-900";
      const title = document.createElement(item.href ? "a" : "span");
      title.dir = "auto";
      title.textContent = item.name || t("Establishment");
      if (item.href && title instanceof HTMLAnchorElement) {
        title.href = item.href;
        title.className = "block text-base font-semibold leading-6 text-sky-700 hover:underline";
      } else {
        title.className = "block text-base font-semibold leading-6";
      }
      const address1 = formatAddress1(
        {
          province: locationName(
            localizedAddressValue(item.province, i18n.language),
            localizedAddressValue(item.province_local, i18n.language),
          ),
          district: locationName(
            localizedAddressValue(item.district, i18n.language),
            localizedAddressValue(item.district_local, i18n.language),
          ),
          village: item.village,
          market: item.market,
          floor: item.floor,
          house_number: item.house_number,
        },
        i18n.language,
        t,
      );
      const createAddressLine = (labelText: string, valueText: string) => {
        const line = document.createElement("div");
        line.className = "grid gap-1 border-t border-slate-200 pt-2 first:border-0 first:pt-0";
        const label = document.createElement("span");
        label.className = "text-xs font-medium leading-5 text-slate-500";
        label.textContent = labelText;
        const value = document.createElement("span");
        value.className = "break-words text-sm leading-6 text-slate-800";
        value.dir = "auto";
        value.textContent = valueText || "—";
        line.append(label, value);
        return line;
      };
      content.append(title);
      content.append(createAddressLine(t("Address 1"), address1));
      content.append(
        createAddressLine(
          t("Address 2"),
          localizedAddressValue(item.landmark, i18n.language) ||
            localizedAddressValue(item.neighborhood, i18n.language) ||
            "—",
        ),
      );
      const popup = new Popup({
        offset: 25,
        className: "establishment-map-popup",
      }).setDOMContent(content);
      popup.on("open", () => {
        const popupElement = popup.getElement();
        if (popupElement) popupElement.style.zIndex = "20";
      });
      return popup;
    },
    [i18n.language, locationName, t],
  );
  useEffect(() => {
    if (!container.current) return;
    let map: Map | undefined;
    let observer: ResizeObserver | undefined;
    try {
      map = new Map({
        container: container.current,
        center: [longitude, latitude],
        zoom: 17,
        scrollZoom: false,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            streets: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 19,
              attribution:
                '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
            },
          },
          layers: [{ id: "streets", type: "raster", source: "streets" }],
        },
      });
      mapRef.current = map;
      map.addControl(new AttributionControl({ compact: false }));
      const currentMarker = new Marker({ color: "#1e4976" }).setLngLat([
        longitude,
        latitude,
      ]);
      currentMarkerRef.current = currentMarker;
      if (name || address) {
        currentMarker.setPopup(
          buildPopup({ name: name || t("Establishment"), address }),
        );
      }
      currentMarker.addTo(map);
      // The selected establishment must stay visible when nearby pins overlap it.
      const currentElement = currentMarker.getElement();
      currentElement.style.zIndex = "5";
      currentElement.setAttribute("data-current-establishment", "true");
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      observer = new ResizeObserver(() => map?.resize());
      observer.observe(container.current);
    } catch {
      // Keep the map card unobstructed if the map library cannot initialize.
    }
    return () => {
      observer?.disconnect();
      currentMarkerRef.current = null;
      mapRef.current = null;
      map?.remove();
    };
  }, [address, buildPopup, latitude, longitude, name, t]);
  const currentRow = nearby.data?.results.find((row) => row.id === id);
  useEffect(() => {
    const marker = currentMarkerRef.current;
    if (!marker) return;
    if (currentRow) {
      marker.setPopup(buildPopup({ ...currentRow, href: undefined }));
    } else if (name || address) {
      marker.setPopup(buildPopup({ name: name || t("Establishment"), address }));
    }
  }, [address, buildPopup, currentRow, name, t]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = (nearby.data?.results ?? [])
      .filter((row) => row.id !== id)
      .map((row) => {
        const marker = new Marker({ color: "#d97706", scale: 0.8 })
          .setLngLat([row.longitude, row.latitude])
          .setPopup(
            buildPopup({
              ...row,
              href: `/establishments/${encodeURIComponent(row.id)}`,
            }),
          )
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
