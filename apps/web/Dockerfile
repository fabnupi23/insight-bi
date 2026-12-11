# syntax=docker/dockerfile:1
# Build context: the repository root (npm workspaces share one lockfile).
#   docker build -f apps/web/Dockerfile -t insightbi-web .

# ---------- build: the static bundle ----------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web --ignore-scripts --no-audit --no-fund
COPY apps/web apps/web
RUN npm run build --workspace apps/web

# ---------- runtime: unprivileged nginx (runs as uid 101, listens on 8080) ----------
FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
