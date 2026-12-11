import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client";

/**
 * Dashboard data only changes when a new dataset is published, and the API answers
 * revalidations with 304, so results stay fresh for a minute and client errors (4xx) are
 * not retried: a bad filter will not become valid by asking again.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      },
    },
  });
}
