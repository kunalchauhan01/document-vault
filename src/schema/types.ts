/**
 * TypeScript mirrors of the SDL in `schema.graphql`.
 *
 * The project is schema-first, so these are maintained by hand and kept in step
 * with the SDL. On a longer-lived service this file is exactly what
 * `graphql-codegen` would emit; with two types and six operations, generating it
 * would add a build step and a dependency for very little benefit -- and the
 * integration tests execute real operations against the real SDL, so a drift
 * between the two shows up as a failing test rather than as a silent `any`.
 */
import type { Collection, Document } from "../generated/prisma/client.ts";

export type CollectionModel = Collection;
export type DocumentModel = Document;

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

/**
 * What the `documents` resolvers return. `totalCount` is a thunk rather than a
 * number so the extra COUNT query only runs when a client selects that field.
 */
export interface DocumentConnectionSource {
  nodes: DocumentModel[];
  pageInfo: PageInfo;
  totalCount: () => Promise<number>;
}

export interface PaginationArgs {
  take?: number | null;
  cursor?: string | null;
}

export interface DocumentFilterArgs {
  search?: string | null;
  isArchived?: boolean | null;
}

export interface QueryCollectionArgs {
  id: string;
}

export interface QueryDocumentsArgs extends PaginationArgs, DocumentFilterArgs {
  collectionId?: string | null;
}

export type CollectionDocumentsArgs = PaginationArgs & DocumentFilterArgs;

export interface CreateCollectionInput {
  name: string;
  slug: string;
}

export interface CreateDocumentInput {
  title: string;
  content: string;
  tags?: string[] | null;
  collectionId: string;
}

export interface UpdateDocumentInput {
  title?: string | null;
  content?: string | null;
  tags?: string[] | null;
  isArchived?: boolean | null;
}

export interface MutationCreateCollectionArgs {
  input: CreateCollectionInput;
}

export interface MutationCreateDocumentArgs {
  input: CreateDocumentInput;
}

export interface MutationUpdateDocumentArgs {
  id: string;
  input: UpdateDocumentInput;
}

export interface MutationDeleteDocumentArgs {
  id: string;
}

export interface MutationMoveDocumentArgs {
  id: string;
  collectionId: string;
}
