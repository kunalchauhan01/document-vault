# Multi-stage so the runtime image carries the application and its dependencies,
# but none of the build tooling or the source of the generated client.

FROM oven/bun:1.3-alpine AS base
WORKDIR /app

# --- dependencies ------------------------------------------------------------
# Cached on the lockfile alone, so editing source does not reinstall packages.
# --ignore-scripts because the postinstall hook expects the source tree, which is
# not copied at this stage.
FROM base AS deps
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts

# --- build -------------------------------------------------------------------
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# `prisma generate` reads the datasource URL through prisma.config.ts, so the
# variable has to be set even though nothing connects during generation. The real
# URL is supplied at runtime; this placeholder never leaves the build stage.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
RUN bunx prisma generate

# --- runtime -----------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production
ENV PORT=4000

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./prisma.config.ts
COPY --from=build /app/package.json ./package.json

# The base image ships a non-root `bun` user; running as root in a container that
# only needs to answer HTTP buys nothing.
USER bun

EXPOSE 4000
CMD ["bun", "src/index.ts"]
