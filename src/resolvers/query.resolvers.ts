import type { GraphQLContext } from "../context.ts";
import type {
  CollectionModel,
  DocumentConnectionSource,
  QueryCollectionArgs,
  QueryDocumentsArgs,
} from "../schema/types.ts";
import { findCollection, listCollections } from "../services/collection.service.ts";
import { buildDocumentConnection } from "./connection.ts";

/**
 * Query resolvers.
 *
 * These are deliberately thin: argument shape in, service call out. Everything
 * worth testing -- validation, filtering, pagination -- lives in the services, so
 * it is exercised the same way whether it is reached from a query or a mutation.
 */
export const queryResolvers = {
  collections: (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ): Promise<CollectionModel[]> => listCollections(context.prisma),

  /** Null rather than an error: "no such collection" is a normal answer to a lookup. */
  collection: (
    _parent: unknown,
    args: QueryCollectionArgs,
    context: GraphQLContext,
  ): Promise<CollectionModel | null> => findCollection(context.prisma, args.id),

  documents: (
    _parent: unknown,
    args: QueryDocumentsArgs,
    context: GraphQLContext,
  ): Promise<DocumentConnectionSource> => buildDocumentConnection(context.prisma, args),
};
