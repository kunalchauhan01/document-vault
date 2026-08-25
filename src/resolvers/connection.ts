import type { PrismaClient } from "../generated/prisma/client.ts";
import type { DocumentConnectionSource, QueryDocumentsArgs } from "../schema/types.ts";
import type { DocumentFilter } from "../services/document.service.ts";
import { countDocuments, listDocuments } from "../services/document.service.ts";
import { assertCursor, assertTake, assertUuid, normalizeSearch } from "../validation.ts";

/**
 * Shared by `Query.documents` and `Collection.documents` so both entry points
 * validate arguments, filter and paginate identically.
 */
export async function buildDocumentConnection(
  prisma: PrismaClient,
  args: QueryDocumentsArgs,
): Promise<DocumentConnectionSource> {
  const collectionId = args.collectionId ?? null;

  const filter: DocumentFilter = {
    collectionId: collectionId === null ? null : assertUuid(collectionId, "collectionId"),
    search: normalizeSearch(args.search),
    isArchived: args.isArchived ?? null,
  };

  const page = await listDocuments(prisma, filter, {
    take: assertTake(args.take),
    cursor: assertCursor(args.cursor),
  });

  return {
    nodes: page.nodes,
    pageInfo: { hasNextPage: page.hasNextPage, endCursor: page.endCursor },
    // Deferred: the COUNT only runs if the client selects `totalCount`.
    totalCount: () => countDocuments(prisma, filter),
  };
}
