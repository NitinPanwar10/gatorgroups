# One image that serves both the API and the built React app.
# Build:  docker build -t gatorgroups .
# Run:    docker compose up   (see docker-compose.yml)

# ---- 1. Install all dependencies (cached unless package files change) ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN MONGOMS_DISABLE_POSTINSTALL=1 npm ci

# ---- 2. Build client and server ----
FROM deps AS build
COPY . .
RUN npm run build

# ---- 3. Small runtime image with production dependencies only ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    CLIENT_DIST_DIR=/app/client/dist
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace server && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:4000/api/health || exit 1
CMD ["node", "server/dist/index.js"]
