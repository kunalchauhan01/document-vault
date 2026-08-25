import type { GraphQLContext } from "../context.ts";
import type {
  CollectionModel,
  DocumentModel,
  MutationCreateCollectionArgs,
  MutationCreateDocumentArgs,
  MutationDeleteDocumentArgs,
  MutationMoveDocumentArgs,
  MutationUpdateDocumentArgs,
} from "../schema/types.ts";
import { createCollection } from "../services/collection.service.ts";
import {
  createDocument,
  deleteDocument,
  moveDocument,
  updateDocument,
} from "../services/document.service.ts";

export const mutationResolvers = {
  createCollection: (
    _parent: unknown,
    args: MutationCreateCollectionArgs,
    context: GraphQLContext,
  ): Promise<CollectionModel> => createCollection(context.prisma, args.input),

  createDocument: (
    _parent: unknown,
    args: MutationCreateDocumentArgs,
    context: GraphQLContext,
  ): Promise<DocumentModel> => createDocument(context.prisma, args.input),

  updateDocument: (
    _parent: unknown,
    args: MutationUpdateDocumentArgs,
    context: GraphQLContext,
  ): Promise<DocumentModel> => updateDocument(context.prisma, args.id, args.input),

  deleteDocument: (
    _parent: unknown,
    args: MutationDeleteDocumentArgs,
    context: GraphQLContext,
  ): Promise<boolean> => deleteDocument(context.prisma, args.id),

  moveDocument: (
    _parent: unknown,
    args: MutationMoveDocumentArgs,
    context: GraphQLContext,
  ): Promise<DocumentModel> => moveDocument(context.prisma, args.id, args.collectionId),
};
