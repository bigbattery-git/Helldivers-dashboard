# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.15.0 --activate
WORKDIR /app

# Dependencies (postinstall runs `prisma generate`, which needs the schema and config).
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# Vendored tracking-log SDK (`file:` dependency) must exist before install.
COPY vendor ./vendor
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src/lib/db-url.ts ./src/lib/db-url.ts
RUN pnpm install --frozen-lockfile

# Build without a database: data functions return empty values during the build phase.
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
# tracking-log browser SDK settings are baked into the bundle; an empty key disables it.
ARG TRACKING_LOG_PROJECT_ID
ARG TRACKING_LOG_KEY
ARG TRACKING_LOG_RELEASE
ENV NEXT_PUBLIC_TRACKING_LOG_ENDPOINT=https://tracking-log.wonsang.dev \
  NEXT_PUBLIC_TRACKING_LOG_PROJECT_ID=$TRACKING_LOG_PROJECT_ID \
  NEXT_PUBLIC_TRACKING_LOG_KEY=$TRACKING_LOG_KEY \
  NEXT_PUBLIC_TRACKING_LOG_RELEASE=$TRACKING_LOG_RELEASE
RUN pnpm build && mkdir -p public
# Upload browser source maps to tracking-log, then delete them so the original source is never
# served. Without the upload key (local build, PR) just delete them.
RUN --mount=type=secret,id=TRACKING_LOG_UPLOAD_KEY,env=TRACKING_LOG_UPLOAD_KEY \
  if [ -n "${TRACKING_LOG_UPLOAD_KEY:-}" ] && [ -n "$TRACKING_LOG_RELEASE" ]; then \
    pnpm exec tracking-log-sourcemaps --endpoint https://tracking-log.wonsang.dev \
      --project "$TRACKING_LOG_PROJECT_ID" --release "$TRACKING_LOG_RELEASE" \
      --dir .next/static --url-prefix /_next/static --delete-after-upload; \
  else find .next/static -name '*.map' -delete; fi

# Prisma CLI for `migrate deploy` at startup. The standalone node_modules is traced for the
# server only, so the CLI and its config get their own directory with a full install.
FROM node:24-alpine AS migrate
RUN apk add --no-cache openssl
WORKDIR /opt/prisma
COPY package.json /tmp/package.json
RUN version=$(node -p "require('/tmp/package.json').devDependencies.prisma") \
  && echo '{"private":true}' > package.json \
  && npm install --no-audit --no-fund --omit=dev "prisma@$version" \
  && npm cache clean --force
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src/lib/db-url.ts ./src/lib/db-url.ts

FROM node:24-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production \
  NEXT_TELEMETRY_DISABLED=1 \
  HOSTNAME=0.0.0.0 \
  PORT=3000
# Same release as the browser bundle; the collect key comes from the server .env.
ARG TRACKING_LOG_RELEASE
ENV TRACKING_LOG_RELEASE=$TRACKING_LOG_RELEASE
COPY --from=migrate --chown=node:node /opt/prisma /opt/prisma
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# `public/` is optional; the build stage creates it empty when absent.
COPY --from=build --chown=node:node /app/public ./public
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
USER node
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
