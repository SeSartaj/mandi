import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";

// MapLibre 6 ships a separate ESM worker. Let Vite bundle it and its imports
// rather than looking for an unbundled worker beside an optimized JS chunk.
setWorkerUrl(workerUrl);
