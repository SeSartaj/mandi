import { QueryClient } from "@tanstack/react-query";
import { isAxiosError, isCancel } from "axios";

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2 || isCancel(error) || !isAxiosError(error)) return false;

  const status = error.response?.status;
  if (status !== undefined) {
    return status === 408 || status === 429 || status >= 500;
  }

  return ["ERR_NETWORK", "ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? "");
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetryQuery,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
