# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.15.0 --activate
WORKDIR /app

# Dependencies (postinstall runs `prisma generate`, which needs the schema and config).
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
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
RUN pnpm build && mkdir -p public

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
COPY --from=migrate --chown=node:node /opt/prisma /opt/prisma
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# `public/` is optional; the build stage creates it empty when absent.
COPY --from=build --chown=node:node /app/public ./public
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
USER node
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
