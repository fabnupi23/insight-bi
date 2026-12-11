import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiFilters, type Filters } from "../filters/filters";
import type { Query } from "./client";
import { useApi } from "./context";
import type {
  Breakdown,
  Cohorts,
  Comparison,
  DataQuality,
  Dimension,
  Grain,
  Kpis,
  Meta,
  MetricId,
  Segments,
  Timeseries,
} from "./types";

/**
 * One hook per endpoint. The query key is the endpoint plus its exact parameters, so views
 * that ask for the same slice share one request. `keepPreviousData` keeps the previous
 * render on screen while a new slice loads (no skeleton flash, no layout jump).
 */
function useEndpoint<T>(path: string, query: Query, enabled = true) {
  const client = useApi();
  return useQuery({
    queryKey: [path, query],
    queryFn: ({ signal }) => client.get<T>(path, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export const useMeta = () => useEndpoint<Meta>("/meta", {});

export const useKpis = (filters: Filters, comparison: Comparison, metrics?: MetricId[]) =>
  useEndpoint<Kpis>("/kpis", { ...apiFilters(filters), compare: comparison, metric: metrics });

export const useTimeseries = (filters: Filters, metric: MetricId, grain: Grain) =>
  useEndpoint<Timeseries>("/timeseries", { ...apiFilters(filters), metric, grain });

export const useBreakdown = (
  filters: Filters,
  dimension: Dimension,
  metric: MetricId,
  limit: number,
) => useEndpoint<Breakdown>("/breakdown", { ...apiFilters(filters), dimension, metric, limit });

export const useCohorts = (filters: Filters) =>
  useEndpoint<Cohorts>("/cohorts", apiFilters(filters));

export const useSegments = (filters: Filters) =>
  useEndpoint<Segments>("/segments", { country: filters.countries, segment: filters.segments });

export const useDataQuality = () => useEndpoint<DataQuality>("/data-quality", {});
