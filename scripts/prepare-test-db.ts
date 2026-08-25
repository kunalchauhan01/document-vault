/**
 * Applies the committed migrations to the integration-test database.
 *
 * `migrate deploy` rather than `migrate dev`: it only replays what is already in
 * prisma/migrations and never prompts or generates a new migration, which is what
 * you want in a test or CI run.
 *
 * DATABASE_URL is overridden for the child process only, so this can never touch
 * the development database.
 */
import { spawnSync } from "node:child_process";

import { testDatabaseUrl } from "../src/env.ts";

const result = spawnSync("bunx", ["prisma", "migrate", "deploy"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
});

if (result.error !== undefined) {
  console.error("[prepare-test-db] failed to run prisma migrate deploy:", result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
