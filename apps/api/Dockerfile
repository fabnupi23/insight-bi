# syntax=docker/dockerfile:1
# Build context: the repository root (npm workspaces share one lockfile).
#   docker build -f apps/api/Dockerfile -t insightbi-api .

ARG NODE_VERSION=24-alpine

# ---------- build: compile TypeScript ----------
FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --ignore-scripts --no-audit --no-fund
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build --workspace apps/api

# ---------- runtime: production dependencies + compiled output, non-root ----------
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    && mkdir -p /data && chown node:node /data
COPY --from=build /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
USER node
# The downloaded dataset (CC BY 4.0) is kept in a volume, never baked into the image.
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
# Default: the API. The same image runs the CLIs:
#   node dist/cli/migrate.js | node dist/cli/ingest.js [--fixture] | node dist/cli/download.js
CMD ["node", "dist/server.js"]
