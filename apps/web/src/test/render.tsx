import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { App } from "../App";
import { createFakeApi, type FakeError } from "./fake-api";

/** Renders the current location so tests can assert on the URL the app wrote. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

/** The whole app at `path`, against the fake API, with a fresh cache and no retries. */
export function renderApp(path = "/", failures: Record<string, FakeError> = {}) {
  const api = createFakeApi(failures);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const user = userEvent.setup();
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <App queryClient={queryClient} client={api.client} />
      <LocationProbe />
    </MemoryRouter>,
  );
  const location = () => view.getByTestId("location").textContent ?? "";
  return { ...view, api, user, location };
}
