import { createPrismaClient } from "../../../src/db/prisma.ts";
import { testDatabaseUrl } from "../../../src/env.ts";
import type { PrismaClient } from "../../../src/generated/prisma/client.ts";
import { createServer } from "../../../src/server.ts";

/**
 * Boots the real server against the Dockerized test database.
 *
 * GraphQL Yoga is a `fetch` handler, so operations go through the same HTTP path a
 * client takes -- request parsing, validation, execution, error formatting -- with
 * no port to bind and no server to tear down. What is under test is the whole
 * stack from SDL to Postgres, not a resolver in isolation.
 */

export interface GraphQLResponse<TData> {
  data?: TData | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
}

export interface TestServer {
  prisma: PrismaClient;
  execute<TData>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<GraphQLResponse<TData>>;
  /** Removes all rows. Documents first: they hold the foreign key. */
  reset(): Promise<void>;
  dispose(): Promise<void>;
}

export function createTestServer(): TestServer {
  const prisma = createPrismaClient(testDatabaseUrl());
  const yoga = createServer(prisma);

  return {
    prisma,

    async execute<TData>(query: string, variables?: Record<string, unknown>) {
      const response = await yoga.fetch(
        "http://document-vault.test/graphql",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query, variables }),
        },
        {},
      );
      return (await response.json()) as GraphQLResponse<TData>;
    },

    async reset() {
      await prisma.document.deleteMany();
      await prisma.collection.deleteMany();
    },

    async dispose() {
      await prisma.$disconnect();
    },
  };
}

/** Fails the test with the actual GraphQL errors instead of an opaque "undefined". */
export function expectData<TData>(response: GraphQLResponse<TData>): TData {
  if (response.errors !== undefined || response.data == null) {
    throw new Error(`Expected data but got errors: ${JSON.stringify(response.errors)}`);
  }
  return response.data;
}

export function firstError(response: GraphQLResponse<unknown>): {
  message: string;
  extensions?: Record<string, unknown>;
} {
  const error = response.errors?.[0];
  if (error === undefined) {
    throw new Error(`Expected an error but the operation succeeded: ${JSON.stringify(response)}`);
  }
  return error;
}
