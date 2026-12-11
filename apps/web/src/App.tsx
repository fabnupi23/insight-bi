import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, Route, Routes } from "react-router";
import { api, type ApiClient } from "./api/client";
import { ApiContext } from "./api/context";
import { Layout, Notice } from "./components/Layout";
import { Customers } from "./pages/Customers";
import { DataQuality } from "./pages/DataQuality";
import { Overview } from "./pages/Overview";
import { Products } from "./pages/Products";
import { Report } from "./pages/Report";

function NotFound() {
  return (
    <Notice title="Page not found">
      <p>
        <Link to="/">Back to the overview</Link>
      </p>
    </Notice>
  );
}

export function App({
  queryClient,
  client = api,
}: {
  queryClient: QueryClient;
  client?: ApiClient;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={client}>
        <Layout>
          {(meta) => (
            <Routes>
              <Route path="/" element={<Overview meta={meta} />} />
              <Route path="/customers" element={<Customers meta={meta} />} />
              <Route path="/products" element={<Products meta={meta} />} />
              <Route path="/quality" element={<DataQuality />} />
              <Route path="/report" element={<Report meta={meta} />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          )}
        </Layout>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}
