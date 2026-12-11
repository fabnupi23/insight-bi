import { type ReactNode, useId, useState } from "react";
import type { Meta } from "../api/types";
import { formatRange, humanize } from "../lib/format";
import { activeFilterCount, activePreset, datePresets, type Filters, toggle } from "./filters";

/** A dropdown checklist (countries, segments): native <details>, searchable when long. */
function Checklist({
  label,
  options,
  selected,
  onChange,
  searchable = false,
}: {
  label: string;
  options: { value: string; label: string; hint?: string }[];
  selected: string[];
  onChange: (values: string[]) => void;
  searchable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const visible = options.filter((option) =>
    option.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <details className="checklist">
      <summary>
        {label}
        {selected.length ? <span className="count">{selected.length}</span> : null}
      </summary>
      <div className="checklist-panel">
        {searchable ? (
          <>
            <label htmlFor={searchId} className="visually-hidden">
              Search {label.toLowerCase()}
            </label>
            <input
              id={searchId}
              type="search"
              placeholder={`Search ${label.toLowerCase()}`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </>
        ) : null}
        <ul>
          {visible.map((option) => (
            <li key={option.value}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(option.value)}
                  onChange={() => onChange(toggle(selected, option.value))}
                />
                <span>{option.label}</span>
                {option.hint ? <span className="muted hint">{option.hint}</span> : null}
              </label>
            </li>
          ))}
          {visible.length === 0 ? <li className="muted">No match</li> : null}
        </ul>
      </div>
    </details>
  );
}

function Chip({
  children,
  onRemove,
  label,
}: {
  children: ReactNode;
  onRemove: () => void;
  label: string;
}) {
  return (
    <li className="chip">
      {children}
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove}>
        ×
      </button>
    </li>
  );
}

/**
 * The one filter row above the dashboards. Date range first (presets relative to the last
 * day of data, or a custom range), then the dimension filters. Everything below re-renders
 * against the same slice, so the numbers on a page always agree.
 */
export function FilterBar({
  meta,
  filters,
  onChange,
}: {
  meta: Meta;
  filters: Filters;
  onChange: (next: Filters) => void;
}) {
  const presets = datePresets(meta.dateRange);
  const preset = activePreset(presets, filters);
  const [custom, setCustom] = useState(!preset);
  const ids = { range: useId(), from: useId(), to: useId() };
  const { minDate, maxDate } = meta.dateRange;

  const setRange = (from?: string, to?: string) => onChange({ ...filters, from, to });

  return (
    <section className="filter-bar" aria-label="Filters">
      <div className="filter-row">
        <div className="field">
          <label htmlFor={ids.range}>Period</label>
          <select
            id={ids.range}
            value={custom ? "custom" : (preset?.id ?? "custom")}
            onChange={(event) => {
              if (event.target.value === "custom") return setCustom(true);
              setCustom(false);
              const chosen = presets.find((item) => item.id === event.target.value);
              setRange(chosen?.from, chosen?.to);
            }}
          >
            {presets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option value="custom">Custom range…</option>
          </select>
        </div>
        {custom ? (
          <>
            <div className="field">
              <label htmlFor={ids.from}>From</label>
              <input
                id={ids.from}
                type="date"
                min={minDate}
                max={maxDate}
                value={filters.from ?? minDate}
                onChange={(event) => setRange(event.target.value || undefined, filters.to)}
              />
            </div>
            <div className="field">
              <label htmlFor={ids.to}>To</label>
              <input
                id={ids.to}
                type="date"
                min={minDate}
                max={maxDate}
                value={filters.to ?? maxDate}
                onChange={(event) => setRange(filters.from, event.target.value || undefined)}
              />
            </div>
          </>
        ) : null}
        <Checklist
          label="Countries"
          searchable
          options={meta.countries.map((country) => ({
            value: country.name,
            label: country.name,
            hint: `${country.orders.toLocaleString("en-GB")} orders`,
          }))}
          selected={filters.countries}
          onChange={(countries) => onChange({ ...filters, countries })}
        />
        <Checklist
          label="Segments"
          options={meta.segments.map((segment) => ({ value: segment, label: segment }))}
          selected={filters.segments}
          onChange={(segments) => onChange({ ...filters, segments })}
        />
        <Checklist
          label="Customer type"
          options={meta.customerTypes.map((type) => ({ value: type, label: humanize(type) }))}
          selected={filters.customerTypes}
          onChange={(customerTypes) => onChange({ ...filters, customerTypes })}
        />
        {activeFilterCount(filters) > 0 ? (
          <button
            type="button"
            className="ghost"
            onClick={() => onChange({ countries: [], segments: [], customerTypes: [] })}
          >
            Clear all
          </button>
        ) : null}
      </div>
      {activeFilterCount(filters) > 0 ? (
        <ul className="chips" aria-label="Active filters">
          {filters.from || filters.to ? (
            <Chip label="date range" onRemove={() => setRange(undefined, undefined)}>
              {preset ? preset.label : formatRange(filters.from ?? minDate, filters.to ?? maxDate)}
            </Chip>
          ) : null}
          {filters.countries.map((country) => (
            <Chip
              key={country}
              label={country}
              onRemove={() =>
                onChange({ ...filters, countries: toggle(filters.countries, country) })
              }
            >
              {country}
            </Chip>
          ))}
          {filters.segments.map((segment) => (
            <Chip
              key={segment}
              label={segment}
              onRemove={() => onChange({ ...filters, segments: toggle(filters.segments, segment) })}
            >
              {segment}
            </Chip>
          ))}
          {filters.customerTypes.map((type) => (
            <Chip
              key={type}
              label={`${type} customers`}
              onRemove={() =>
                onChange({ ...filters, customerTypes: toggle(filters.customerTypes, type) })
              }
            >
              {humanize(type)} customers
            </Chip>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
