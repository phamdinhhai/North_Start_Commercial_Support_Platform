# syntax=docker/dockerfile:1.7
# North Start Commercial Support Platform — Production Container Image Baseline
# Build from repository root:
#   docker build -f product/infra/production/Dockerfile -t north-start-api:local .
#
# Non-root runtime layout:
#   /workspace/product/dist/main.js            (API + Web BFF entrypoint)
#   /workspace/product/dist/scripts/migrate.js (Forward/rollback schema migrator)
#   /workspace/product/dist/scripts/sync-worker.js (Recurring sync worker)
#   /workspace/product/migrations/*.sql        (Required by migrate.js)
#   /workspace/frontend/dist/                  (Mounted at /v1/app/ by register-frontend.ts)

FROM node:22-alpine AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ARG APP_BUILD_SHA=""
ENV APP_BUILD_SHA=${APP_BUILD_SHA}
RUN npm run build

FROM node:22-alpine AS backend-builder
WORKDIR /build/product
COPY product/package.json product/package-lock.json ./
RUN npm ci
COPY product/nest-cli.json product/tsconfig.json ./
COPY product/src ./src
COPY product/migrations ./migrations
COPY product/scripts ./scripts
ARG APP_BUILD_SHA=""
ENV APP_BUILD_SHA=${APP_BUILD_SHA}
RUN npm run build

FROM node:22-alpine AS prod-deps
WORKDIR /deps/product
COPY product/package.json product/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /workspace/product

COPY --chown=1000:1000 --from=prod-deps /deps/product/node_modules ./node_modules
COPY --chown=1000:1000 --from=backend-builder /build/product/package.json ./package.json
COPY --chown=1000:1000 --from=backend-builder /build/product/dist ./dist
COPY --chown=1000:1000 product/migrations ./migrations
COPY --chown=1000:1000 --from=frontend-builder /build/frontend/dist /workspace/frontend/dist

RUN mkdir -p /workspace/product/.runtime-local /var/run/north-start \
  && chown 1000:1000 /workspace /workspace/product /workspace/product/.runtime-local /var/run/north-start

USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
