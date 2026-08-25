import type { GraphQLContext } from "../context.ts";
import type {
  CollectionDocumentsArgs,
  CollectionModel,
  DocumentConnectionSource,
  DocumentModel,
} from "../schema/types.ts";
import { buildDocumentConnection } from "./connection.ts";

export const collectionResolvers = {
  /**
   * Nested documents. The parent's id overrides any `collectionId` the client
   * could otherwise smuggle in, so this field can only ever return documents
   * belonging to this collection.
   */
  documents: (
    parent: CollectionModel,
    args: CollectionDocumentsArgs,
    context: GraphQLContext,
  ): Promise<DocumentConnectionSource> =>
    buildDocumentConnection(context.prisma, { ...args, collectionId: parent.id }),
};

export const documentResolvers = {
  /** Batched through the per-request DataLoader; see src/context.ts. */
  collection: (
    parent: DocumentModel,
    _args: unknown,
    context: GraphQLContext,
  ): Promise<CollectionModel> => context.loaders.collectionById.load(parent.collectionId),
};

export const documentConnectionResolvers = {
  totalCount: (parent: DocumentConnectionSource): Promise<number> => parent.totalCount(),
};
