import { createYoga, type YogaServerInstance } from "graphql-yoga";

import { createContextFactory, type GraphQLContext } from "./context.ts";
import { isProduction } from "./env.ts";
import type { PrismaClient } from "./generated/prisma/client.ts";
import { buildSchema } from "./schema/index.ts";

/**
 * Builds the Yoga request handler.
 *
 * Yoga is a plain `fetch` handler, so this is what both `Bun.serve` and the
 * integration tests consume -- the tests exercise the same HTTP path a client
 * takes, without binding a port.
 *
 * The Prisma client is injected rather than imported so tests can point the same
 * server at the test database.
 */
export function createServer(
  prisma: PrismaClient,
): YogaServerInstance<Record<string, never>, GraphQLContext> {
  return createYoga<Record<string, never>, GraphQLContext>({
    schema: buildSchema(),
    context: createContextFactory(prisma),
    graphqlEndpoint: "/graphql",
    landingPage: false,
    // GraphiQL is a development convenience; it has no place on a production surface.
    graphiql: !isProduction(),
    // Errors we raise deliberately are GraphQLErrors and pass through with their
    // `extensions.code`. Anything else is a bug on our side and is masked, so an
    // unexpected failure cannot leak a stack trace or a connection string.
    maskedErrors: true,
  });
}
