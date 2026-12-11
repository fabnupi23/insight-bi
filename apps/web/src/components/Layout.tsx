import { type ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { ApiError } from "../api/client";
import { useMeta } from "../api/hooks";
import type { Meta } from "../api/types";
import { FilterBar } from "../filters/FilterBar";
import { useFilters } from "../filters/useFilters";
import { formatDate } from "../lib/format";

type Theme = "system" | "light" | "dark";
const THEME_KEY = "insightbi-theme";
const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };

/** Light, dark or follow the OS; the choice is stored and applied as <html data-theme>. */
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
      localStorage.removeItem(THEME_KEY);
    } else {
      root.setAttribute("data-theme", theme);
      localStorage.setItem(THEME_KEY, theme);
    }
  }, [theme]);
  return [theme, () => setTheme((current) => NEXT[current])];
}

const PAGES = [
  { to: "/", label: "Overview", filtered: true },
  { to: "/customers", label: "Customers", filtered: true },
  { to: "/products", label: "Products", filtered: true },
  { to: "/quality", label: "Data quality", filtered: false },
  { to: "/report", label: "Report", filtered: true },
];

/** Navigation keeps the current filters: switching page keeps the slice. */
function Navigation({ search }: { search: string }) {
  return (
    <nav aria-label="Dashboards">
      <ul>
        {PAGES.map((page) => (
          <li key={page.to}>
            <NavLink
              to={{ pathname: page.to, search: page.filtered && search ? `?${search}` : "" }}
              end
            >
              {page.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Attribution({ meta }: { meta: Meta }) {
  return (
    <footer className="site-footer">
      <p>
        Data: {meta.source.name}
        {meta.source.citation ? (
          <>
            {" "}
            · {meta.source.citation.replace(/ https:\/\/doi\.org\/\S+$/, "")}{" "}
            {meta.source.url ? (
              <a href={meta.source.url} rel="noreferrer">
                {meta.source.url.replace("https://", "")}
              </a>
            ) : null}{" "}
            · Licensed {meta.source.license}
          </>
        ) : null}
      </p>
      <p className="muted">
        Dataset version {meta.dataVersion}, published {formatDate(meta.publishedAt.slice(0, 10))}.
        Covers {formatDate(meta.dateRange.minDate)} to {formatDate(meta.dateRange.maxDate)}. Amounts
        in pounds sterling.
      </p>
    </footer>
  );
}

/** A message for the states where no dashboard can render. */
export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function ErrorNotice({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.code === "no_data") {
    return (
      <Notice title="No data loaded yet">
        <p>
          Run the ingestion first: <code>npm run ingest</code> (the real dataset) or{" "}
          <code>npm run ingest -- --fixture</code>.
        </p>
      </Notice>
    );
  }
  if (error instanceof ApiError && error.code === "validation_error") {
    return (
      <Notice title="These filters are not valid">
        <p>{error.message}. Clear the filters to start again.</p>
      </Notice>
    );
  }
  return (
    <Notice title="Something went wrong">
      <p>
        {error instanceof Error ? error.message : "The dashboard could not be loaded."} Try again in
        a moment.
      </p>
    </Notice>
  );
}

export function Layout({ children }: { children: (meta: Meta) => ReactNode }) {
  const meta = useMeta();
  const { filters, setFilters, search } = useFilters();
  const [theme, cycleTheme] = useTheme();
  const location = useLocation();
  const showFilters = PAGES.find((page) => page.to === location.pathname)?.filtered ?? false;

  return (
    <div className="app">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          InsightBI
        </div>
        <Navigation search={search} />
        <button
          type="button"
          className="ghost theme-toggle"
          onClick={cycleTheme}
          aria-label={`Theme: ${theme}. Change theme`}
        >
          Theme: {theme}
        </button>
      </header>
      {meta.data && showFilters ? (
        <FilterBar meta={meta.data} filters={filters} onChange={setFilters} />
      ) : null}
      <main id="content">
        {meta.isPending ? <p className="loading">Loading…</p> : null}
        {meta.error ? <ErrorNotice error={meta.error} /> : null}
        {meta.data ? children(meta.data) : null}
      </main>
      {meta.data ? <Attribution meta={meta.data} /> : null}
    </div>
  );
}
