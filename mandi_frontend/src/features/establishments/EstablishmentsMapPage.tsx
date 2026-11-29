import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FullscreenControl,
  GeolocateControl,
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
} from "maplibre-gl";
import {
  AlertCircle,
  Building2,
  Check,
  MapPinned,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import EstablishmentsMapSearch from "./EstablishmentsMapSearch";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useApiQuery } from "@/features/shared/api";
import { choiceLabel } from "@/features/shared/labels";
import { useRegistryCatalog } from "@/features/establishments/registry";
import { createEstablishmentMarkers, TYPE_COLORS, UNCLUSTERED_ZOOM } from "./map-markers";
import { createEstablishmentMarker } from "./establishment-marker";
import { useEstablishmentMapPopup, type MapEstablishment } from "./useEstablishmentMapPopup";
import { errorMessage } from "@/lib/api";
import { followMapTheme, getMapStyle } from "@/lib/map-theme";
import { readMapView, saveMapView } from "@/lib/map-view";
import "@/lib/maplibre";

const EMPTY_ROWS: MapEstablishment[] = [];
const MIN_QUERY_ZOOM = 5;
const MAX_QUERY_ZOOM = 18.5;
const MIN_SEARCH_LENGTH = 2;
type Viewport = {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
};

type MapResults = { results: MapEstablishment[]; count: number; truncated: boolean };

/** Row returned by the global establishment search (list endpoint). */
type SearchRow = {
  id: string;
  name: string;
  kind: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  province_name: string | null;
  province_name_local: string | null;
  district_name: string | null;
  district_name_local: string | null;
};

type SearchResults = { results: SearchRow[]; count: number };

/** Renders a real marker pin so the legend shows the same colour and icon. */
function LegendMarker({ kind }: { kind: string }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = createEstablishmentMarker(kind, "");
    element.tabIndex = -1;
    element.removeAttribute("role");
    element.setAttribute("aria-hidden", "true");
    element.removeAttribute("title");
    host.current?.replaceChildren(element);
  }, [kind]);
  return <span ref={host} aria-hidden="true" />;
}

function wrapLongitude(value: number) {
  return ((((value + 180) % 360) + 360) % 360) - 180;
}

function roundedViewport(map: MapLibreMap): Viewport {
  const bounds = map.getBounds();
  const lower = (value: number) => Math.floor(value * 10000) / 10000;
  const upper = (value: number) => Math.ceil(value * 10000) / 10000;
  const wholeWorld = bounds.getEast() - bounds.getWest() >= 360;
  return {
    west: wholeWorld ? -180 : lower(wrapLongitude(bounds.getWest())),
    south: lower(Math.max(-90, bounds.getSouth())),
    east: wholeWorld ? 180 : upper(wrapLongitude(bounds.getEast())),
    north: upper(Math.min(90, bounds.getNorth())),
    zoom: Math.round(map.getZoom() * 10) / 10,
  };
}

function sameViewport(a: Viewport | null, b: Viewport) {
  return Boolean(
    a &&
    a.west === b.west &&
    a.south === b.south &&
    a.east === b.east &&
    a.north === b.north &&
    a.zoom === b.zoom,
  );
}

export default function EstablishmentsMapPage() {
  const { t } = useTranslation();
  const buildPopup = useEstablishmentMapPopup();
  const buildMarkerPopup = useCallback(
    (row: MapEstablishment) =>
      buildPopup({ ...row, href: `/establishments/${encodeURIComponent(row.id)}` }),
    [buildPopup],
  );
  const catalog = useRegistryCatalog();
  const types = useMemo(
    () => catalog.data?.types.map((item) => item.code) ?? Object.keys(TYPE_COLORS),
    [catalog.data?.types],
  );
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [selectedKinds, setSelectedKinds] = useState<string[] | null>(null);
  const [search, setSearch] = useState("");
  // A search result stays in focus until the search changes or the map moves.
  const [focused, setFocused] = useState<MapEstablishment | null>(null);
  const releaseFocus = useRef<() => void>(() => {});
  const flyingToResult = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapZoom, setMapZoom] = useState(() => readMapView().zoom);
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<ReturnType<typeof createEstablishmentMarkers> | null>(null);
  const [mapError, setMapError] = useState<unknown>(null);
  const [markerRevision, setMarkerRevision] = useState(0);
  const queryAllowed =
    viewport !== null && viewport.zoom >= MIN_QUERY_ZOOM && viewport.zoom <= MAX_QUERY_ZOOM;
  const data = useApiQuery<MapResults>(
    ["establishments-map"],
    "/establishments/map/",
    viewport ?? {},
    { enabled: queryAllowed, keepPreviousData: true },
  );
  // Search runs against the whole registry, not just the visible viewport.
  const searchTerm = search.trim();
  const searchRequest = useApiQuery<SearchResults>(
    ["establishments-search"],
    "/establishments/",
    { search: searchTerm, page_size: 8 },
    { enabled: searchTerm.length >= MIN_SEARCH_LENGTH },
  );
  const searchResults = useMemo<MapEstablishment[]>(() => {
    if (searchTerm.length < MIN_SEARCH_LENGTH) return EMPTY_ROWS;
    return (searchRequest.data?.results ?? [])
      .filter((row) => row.latitude !== null && row.longitude !== null)
      .filter((row) => !selectedKinds || selectedKinds.includes(row.kind))
      .map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        address: row.address,
        province: row.province_name,
        province_local: row.province_name_local,
        district: row.district_name,
        district_local: row.district_name_local,
        latitude: row.latitude as number,
        longitude: row.longitude as number,
      }));
  }, [searchRequest.data, searchTerm, selectedKinds]);

  const syncViewport = useCallback((map: MapLibreMap) => {
    const next = roundedViewport(map);
    setMapZoom(next.zoom);
    setViewport((current) => (sameViewport(current, next) ? current : next));
  }, []);

  useEffect(() => {
    releaseFocus.current = () => setFocused(null);
  }, []);

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return;
    const map = new MapLibreMap({
      container: mapElement.current,
      ...readMapView(),
      minZoom: 2,
      maxZoom: MAX_QUERY_ZOOM,
      attributionControl: false,
      style: getMapStyle(),
    });
    mapRef.current = map;
    const rememberView = () => {
      const center = map.getCenter().wrap();
      saveMapView({
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      });
    };
    map.on("moveend", rememberView);
    map.addControl(new NavigationControl({ showCompass: true }), "top-right");
    map.addControl(new GeolocateControl({ trackUserLocation: true }), "top-right");
    map.addControl(
      new FullscreenControl({ container: mapElement.current.parentElement! }),
      "top-right",
    );
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");

    // A style change replaces GeoJSON sources. Rebuild the marker controller
    // against the new source and let the rows effect restore the active filter.
    const onStyleLoad = () => {
      map.addSource("establishments", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterMaxZoom: UNCLUSTERED_ZOOM - 1,
        clusterRadius: 48,
      });
      // A transparent native layer keeps source tiles loaded for MapLibre's
      // clustered Marker instances. It does not draw another set of pins.
      map.addLayer({
        id: "establishment-marker-source",
        type: "circle",
        source: "establishments",
        paint: { "circle-radius": 0, "circle-opacity": 0 },
      });
      markersRef.current = createEstablishmentMarkers(map, setMapError);
      setMarkerRevision((current) => current + 1);
      setMapReady(true);
    };
    map.on("style.load", onStyleLoad);
    const stopFollowingTheme = followMapTheme(map, () => {
      markersRef.current?.remove();
      markersRef.current = null;
      setMapReady(false);
    });
    const onLoad = () => {
      map.on("moveend", () => {
        flyingToResult.current = false;
        syncViewport(map);
      });
      // Panning or zooming by hand drops the single-establishment focus, but
      // the fly-to that reveals a search result must keep it.
      const leaveFocus = () => {
        if (!flyingToResult.current) releaseFocus.current();
      };
      map.on("dragstart", leaveFocus);
      map.on("zoomstart", leaveFocus);
      syncViewport(map);
    };
    map.on("load", onLoad);
    const resizeObserver = new ResizeObserver(() => {
      const { width, height } = mapElement.current?.getBoundingClientRect() ?? {
        width: 0,
        height: 0,
      };
      if (width > 0 && height > 0) map.resize();
    });
    resizeObserver.observe(mapElement.current);
    return () => {
      // Capture even an in-progress pan or fly-to when the route unmounts.
      rememberView();
      stopFollowingTheme();
      resizeObserver.disconnect();
      markersRef.current?.remove();
      markersRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [syncViewport]);

  const resultRows = data.data?.results ?? EMPTY_ROWS;
  // Only the type filter narrows the pins; search navigates globally instead.
  const matchingRows = useMemo(
    () => resultRows.filter((row) => !selectedKinds || selectedKinds.includes(row.kind)),
    [resultRows, selectedKinds],
  );
  // Prefer the viewport row so the popup keeps the richer licensing details.
  const focusedRow = useMemo(
    () => (focused ? (resultRows.find((row) => row.id === focused.id) ?? focused) : null),
    [focused, resultRows],
  );
  useEffect(() => {
    if (!mapReady) return;
    if (focusedRow) {
      markersRef.current?.setRows([focusedRow], buildMarkerPopup, focusedRow.id);
      return;
    }
    markersRef.current?.setRows(queryAllowed ? matchingRows : EMPTY_ROWS, buildMarkerPopup);
  }, [buildMarkerPopup, focusedRow, mapReady, matchingRows, queryAllowed, markerRevision]);

  const toggleKind = (kind: string) => {
    setSelectedKinds((current) => {
      const next = new Set(current ?? types);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next.size === types.length ? null : [...next];
    });
  };

  const zoomMessage =
    mapZoom < MIN_QUERY_ZOOM
      ? t("Zoom in to load establishments.")
      : mapZoom > MAX_QUERY_ZOOM
        ? t("Zoom out slightly to load establishments.")
        : null;

  return (
    <div className="establishments-map-page">
      <div className="establishments-map-frame">
        <div
          ref={mapElement}
          role="region"
          dir="ltr"
          className="establishments-map-canvas"
          aria-label={t("Establishment map")}
        />
        <div className="establishments-map-searchbar">
          <EstablishmentsMapSearch
            search={search}
            results={searchResults}
            loading={searchTerm.length >= MIN_SEARCH_LENGTH && searchRequest.isFetching}
            onSearchChange={(value) => {
              setSearch(value);
              setFocused(null);
            }}
            onSelect={(row) => {
              setFocused(row);
              const map = mapRef.current;
              if (!map) return;
              flyingToResult.current = true;
              map.flyTo({
                center: [row.longitude, row.latitude],
                zoom: Math.max(map.getZoom(), UNCLUSTERED_ZOOM),
                duration: 650,
              });
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="establishments-map-filter-trigger"
                aria-label={t("Filter by establishment type")}
              >
                <SlidersHorizontal className="size-4" aria-hidden="true" />
                <span>{t("Filter types")}</span>
                {selectedKinds && (
                  <span className="establishments-map-filter-total">
                    {types.length - selectedKinds.length}
                  </span>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="establishments-map-filter-menu">
              <DropdownMenuLabel>{t("Establishment types")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setSelectedKinds(null)}>
                <Check className="size-4" aria-hidden="true" />
                {t("All types")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {types.map((kind) => (
                <DropdownMenuCheckboxItem
                  key={kind}
                  checked={selectedKinds === null || selectedKinds.includes(kind)}
                  onCheckedChange={() => toggleKind(kind)}
                  onSelect={(event) => event.preventDefault()}
                >
                  <span
                    className="establishments-map-filter-dot"
                    style={{ backgroundColor: TYPE_COLORS[kind] ?? "#475569" }}
                    aria-hidden="true"
                  />
                  <span>{t(choiceLabel(kind))}</span>
                  <span className="establishments-map-filter-count">
                    {resultRows.filter((row) => row.kind === kind).length}
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {data.isFetching && queryAllowed && (
          <span className="establishments-map-loading" role="status">
            {t("Loading map results…")}
          </span>
        )}
        {zoomMessage && (
          <div className="establishments-map-notice" role="status">
            <MapPinned className="size-4 shrink-0" aria-hidden="true" />
            {zoomMessage}
          </div>
        )}
        {queryAllowed &&
          !data.isFetching &&
          !data.error &&
          mapReady &&
          viewport &&
          !matchingRows.length && (
            <div className="establishments-map-empty" role="status">
              <Building2 className="size-5" aria-hidden="true" />
              {selectedKinds
                ? t("No matching establishments in this view.")
                : t("No geocoded establishments in this view.")}
            </div>
          )}
        {queryAllowed && data.data?.truncated && (
          <div className="establishments-map-truncated" role="status">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {t("Showing the first 2,500 results. Zoom in to narrow the view.")}
          </div>
        )}
        {Boolean(data.error || mapError) && (
          <div className="establishments-map-retry">
            <span>{errorMessage(data.error || mapError)}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setMapError(null);
                setMarkerRevision((current) => current + 1);
                void data.refetch();
              }}
            >
              <RotateCcw className="size-4" />
              {t("Retry")}
            </Button>
          </div>
        )}
        <aside className="establishments-map-legend" aria-label={t("Legend")}>
          <span className="establishments-map-legend-title">{t("Legend")}</span>
          <ul className="establishments-map-legend-items">
            {types.map((kind) => (
              <li key={kind} className="establishments-map-legend-item">
                <LegendMarker kind={kind} />
                <span>{t(choiceLabel(kind))}</span>
              </li>
            ))}
            <li className="establishments-map-legend-item">
              <span className="establishments-map-legend-cluster" aria-hidden="true" />
              <span>{t("Cluster of establishments")}</span>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
