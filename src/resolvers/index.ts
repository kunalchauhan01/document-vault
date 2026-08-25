import { DateTimeScalar } from "../schema/scalars.ts";
import { mutationResolvers } from "./mutation.resolvers.ts";
import { queryResolvers } from "./query.resolvers.ts";
import {
  collectionResolvers,
  documentConnectionResolvers,
  documentResolvers,
} from "./type.resolvers.ts";

/**
 * The resolver map, keyed by the type names in schema.graphql.
 *
 * Fields not listed here (Collection.name, Document.title, ...) are served by
 * GraphQL's default resolver straight off the Prisma row, which is why only the
 * fields that need real work appear.
 */
export const resolvers = {
  DateTime: DateTimeScalar,
  Query: queryResolvers,
  Mutation: mutationResolvers,
  Collection: collectionResolvers,
  Document: documentResolvers,
  DocumentConnection: documentConnectionResolvers,
};
