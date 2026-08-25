// Prisma 7 deliberately dropped implicit `.env` loading, so the CLI only sees
// DATABASE_URL if we load it here. Doing it explicitly also keeps `prisma migrate`
// working under bun, plain node and CI alike.
import "dotenv/config";

import { defineConfig, env } from "prisma/config";

/**
 * Prisma CLI configuration.
 *
 * As of Prisma 7 the connection URL lives here rather than in `schema.prisma`:
 * the CLI (migrate/studio) reads it from this file, while the application runtime
 * opens its own connection through a driver adapter (see src/db/prisma.ts).
 *
 * `DATABASE_URL` is read from `.env`, which `bun` loads automatically. Overriding it
 * in the environment is how `scripts/prepare-test-db.ts` points `migrate deploy` at
 * the integration-test database.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
