import { DeferredMap } from "@/features/establishments/SourceDetails";

function coordinates(value: unknown): { latitude: number; longitude: number } | null {
  let latitude: number;
  let longitude: number;
  if (Array.isArray(value) && value.length >= 2) {
    latitude = Number(value[0]);
    longitude = Number(value[1]);
  } else if (typeof value === "string") {
    const parts = value.trim().split(/[\s,]+/).map(Number);
    if (parts.length < 2) return null;
    latitude = parts[0];
    longitude = parts[1];
  } else if (value && typeof value === "object") {
    const point = value as {
      latitude?: unknown;
      longitude?: unknown;
      lat?: unknown;
      lon?: unknown;
      lng?: unknown;
      type?: unknown;
      coordinates?: unknown;
    };
    if (point.type === "Point" && Array.isArray(point.coordinates)) {
      longitude = Number(point.coordinates[0]);
      latitude = Number(point.coordinates[1]);
    } else {
      latitude = Number(point.latitude ?? point.lat);
      longitude = Number(point.longitude ?? point.lon ?? point.lng);
    }
  } else {
    return null;
  }
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 || latitude > 90 ||
    longitude < -180 || longitude > 180
  ) {
    return null;
  }
  return { latitude, longitude };
}

export default function SubmissionLocationMap({
  title,
  value,
  fallback,
  accuracyMeters,
}: {
  title: string;
  value: unknown;
  fallback: string;
  accuracyMeters?: number | null;
}) {
  const point = coordinates(value);
  if (!point) return fallback ? <span>{fallback}</span> : null;
  return (
    <DeferredMap
      location={point}
      name={title}
      submissionLocation
      accuracyMeters={accuracyMeters}
    />
  );
}