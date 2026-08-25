import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createSchema } from "graphql-yoga";
import type { GraphQLSchema } from "graphql";

import type { GraphQLContext } from "../context.ts";
import { resolvers } from "../resolvers/index.ts";

/**
 * The SDL is the source of truth and is read from disk at startup rather than
 * inlined as a template literal, so `schema.graphql` stays a real .graphql file
 * that editors, linters and codegen tools can work with.
 */
const typeDefs = readFileSync(
  fileURLToPath(new URL("./schema.graphql", import.meta.url)),
  "utf8",
);

export function buildSchema(): GraphQLSchema {
  return createSchema<GraphQLContext>({ typeDefs, resolvers });
}
