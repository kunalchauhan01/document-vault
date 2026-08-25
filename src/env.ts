/**
 * Environment access.
 *
 * Read through functions rather than module-level constants so that importing a
 * module never throws for missing configuration -- unit tests import resolvers
 * without any database configuration present.
 */

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env (bun install does this for you).`,
    );
  }
  return value;
}

export function databaseUrl(): string {
  return required("DATABASE_URL");
}

export function testDatabaseUrl(): string {
  return required("TEST_DATABASE_URL");
}

export function port(): number {
  const raw = process.env["PORT"];
  if (raw === undefined || raw.trim() === "") return 4000;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`PORT must be a valid port number, got "${raw}".`);
  }
  return parsed;
}

export function isProduction(): boolean {
  return process.env["NODE_ENV"] === "production";
}
