type MapView = {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
};

const STORAGE_KEY = "mandi-establishments-map-view";
const DEFAULT_VIEW: MapView = {
  center: [69.17, 34.52],
  zoom: 9,
  bearing: 0,
  pitch: 0,
};
let lastView: MapView | undefined;

/** Remember the camera for this browser tab, including trips to establishment profiles. */
export function readMapView(): MapView {
  if (lastView) return lastView;
  try {
    const view = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (
      view &&
      Array.isArray(view.center) &&
      view.center.length === 2 &&
      view.center.every((value: unknown) => typeof value === "number" && Number.isFinite(value)) &&
      Math.abs(view.center[0]) <= 180 &&
      Math.abs(view.center[1]) <= 85.051129 &&
      typeof view.zoom === "number" &&
      Number.isFinite(view.zoom) &&
      view.zoom >= 2 &&
      view.zoom <= 18.5 &&
      typeof view.bearing === "number" &&
      Number.isFinite(view.bearing) &&
      typeof view.pitch === "number" &&
      Number.isFinite(view.pitch) &&
      view.pitch >= 0 &&
      view.pitch <= 85
    )
      return view;
  } catch {
    // Storage can be disabled, or a saved view can come from an older version.
  }
  return { ...DEFAULT_VIEW, center: [...DEFAULT_VIEW.center] };
}

export function saveMapView(view: MapView) {
  lastView = view;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(view));
  } catch {
    // A storage restriction must never interrupt navigation or map movement.
  }
}
