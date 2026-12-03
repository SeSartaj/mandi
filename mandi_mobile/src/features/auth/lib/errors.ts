import axios from "axios";

export function getApiErrorMessage(error: unknown, fallback: string, connectionError: string): string {
  if (!axios.isAxiosError(error)) return fallback;
  if (!error.response) return connectionError;
  const data: unknown = error.response.data;
  if (data && typeof data === "object" && "detail" in data && typeof data.detail === "string") return data.detail;
  if (data && typeof data === "object") {
    const first = Object.values(data).flatMap((value) => Array.isArray(value) ? value : [value]).find((value) => typeof value === "string");
    if (typeof first === "string") return first;
  }
  return fallback;
}
