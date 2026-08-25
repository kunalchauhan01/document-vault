import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../generated/prisma/client.ts";

/**
 * Builds a Prisma client backed by the `pg` driver adapter.
 *
 * Prisma 7's client is driver-based: it does not read `DATABASE_URL` itself, so the
 * connection string is passed in explicitly. That is also what lets the integration
 * tests point a client at the test database without touching global state.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}
