import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { type Filters, readFilters, writeFilters } from "./filters";

/** The shared filters plus page-level parameters, both read from and written to the URL. */
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);

  const setFilters = useCallback(
    (next: Filters) => setParams((current) => writeFilters(current, next), { replace: false }),
    [setParams],
  );

  /** A page parameter (metric, grain, ...) constrained to its allowed values. */
  const param = useCallback(
    <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
      const value = params.get(key);
      return value !== null && (allowed as readonly string[]).includes(value)
        ? (value as T)
        : fallback;
    },
    [params],
  );

  const setParam = useCallback(
    (key: string, value: string) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.set(key, value);
        return next;
      }),
    [setParams],
  );

  return { filters, setFilters, param, setParam, search: params.toString() };
}
