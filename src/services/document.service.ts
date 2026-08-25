import { isPrismaError, PrismaErrorCode, translatePrismaError } from "../db/prisma-errors.ts";
import { badUserInput, notFound } from "../errors.ts";
import type { Document, Prisma, PrismaClient } from "../generated/prisma/client.ts";
import type { CreateDocumentInput, UpdateDocumentInput } from "../schema/types.ts";
import { assertNonEmpty, assertUuid, LIMITS, normalizeTags } from "../validation.ts";

/**
 * Document reads and writes, including search and cursor pagination.
 */

/** Already-validated filters. Nulls mean "not filtered", never "match null". */
export interface DocumentFilter {
  collectionId: string | null;
  search: string | null;
  isArchived: boolean | null;
}

export interface PageRequest {
  take: number;
  cursor: string | null;
}

export interface DocumentPage {
  nodes: Document[];
  hasNextPage: boolean;
  endCursor: string | null;
}

/**
 * Newest first, with `id` breaking ties.
 *
 * The tiebreaker is not cosmetic: `createdAt` has millisecond precision, so two
 * documents written in the same millisecond would otherwise have an undefined
 * relative order, and a cursor pointing at one of them could skip or repeat the
 * other. Adding the unique `id` makes the total order deterministic.
 */
const ORDER_BY: Prisma.DocumentOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

export function buildDocumentWhere(filter: DocumentFilter): Prisma.DocumentWhereInput {
  const where: Prisma.DocumentWhereInput = {};

  if (filter.collectionId !== null) {
    where.collectionId = filter.collectionId;
  }
  if (filter.isArchived !== null) {
    where.isArchived = filter.isArchived;
  }
  if (filter.search !== null) {
    // Substring match on title OR content, case-insensitive.
    const term = escapeLikeWildcards(filter.search);
    where.OR = [
      { title: { contains: term, mode: "insensitive" } },
      { content: { contains: term, mode: "insensitive" } },
    ];
  }

  return where;
}

/**
 * Escapes the characters LIKE treats as wildcards.
 *
 * Prisma compiles `contains` to `ILIKE '%' || term || '%'` and passes the term
 * through untouched, so a search for "%" would otherwise match every row and a
 * search for "100%" would match far more than it should. Postgres uses backslash
 * as the LIKE escape character by default, so prefixing the three special
 * characters makes them literal. Backslash is escaped first, or the escapes added
 * for `%` and `_` would themselves be escaped.
 */
function escapeLikeWildcards(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * One page of documents.
 *
 * Fetches `take + 1` rows and discards the extra: that is one query rather than a
 * second "is there more?" round trip, and it is why `hasNextPage` is exact rather
 * than a guess based on a full page.
 */
export async function listDocuments(
  prisma: PrismaClient,
  filter: DocumentFilter,
  page: PageRequest,
): Promise<DocumentPage> {
  const rows = await prisma.document.findMany({
    where: buildDocumentWhere(filter),
    orderBy: ORDER_BY,
    take: page.take + 1,
    // `skip: 1` excludes the cursor row itself, so the cursor is the last item of
    // the previous page rather than the first item of this one.
    ...(page.cursor === null ? {} : { cursor: { id: page.cursor }, skip: 1 }),
  });

  const hasNextPage = rows.length > page.take;
  const nodes = hasNextPage ? rows.slice(0, page.take) : rows;

  return { nodes, hasNextPage, endCursor: nodes.at(-1)?.id ?? null };
}

export function countDocuments(prisma: PrismaClient, filter: DocumentFilter): Promise<number> {
  return prisma.document.count({ where: buildDocumentWhere(filter) });
}

export async function createDocument(
  prisma: PrismaClient,
  input: CreateDocumentInput,
): Promise<Document> {
  const title = assertNonEmpty(input.title, "title", LIMITS.title);
  const content = assertNonEmpty(input.content, "content", LIMITS.content);
  const collectionId = assertUuid(input.collectionId, "collectionId");
  const tags = normalizeTags(input.tags ?? []);

  try {
    return await prisma.document.create({
      data: { title, content, tags, collectionId },
    });
  } catch (error) {
    // Foreign key violation => the collection does not exist. Reported as
    // NOT_FOUND rather than a raw constraint error.
    if (isForeignKeyViolation(error)) {
      throw notFound("Collection", collectionId);
    }
    throw translatePrismaError(error) ?? error;
  }
}

export async function updateDocument(
  prisma: PrismaClient,
  id: string,
  input: UpdateDocumentInput,
): Promise<Document> {
  const documentId = assertUuid(id, "id");
  const data: Prisma.DocumentUpdateInput = {};

  // `undefined` means the field was omitted; explicit `null` is a client error for
  // the two columns that are non-nullable. GraphQL's type system cannot express
  // that distinction on an input object, so it is enforced here.
  if (input.title !== undefined) {
    if (input.title === null) throw badUserInput("title must not be null.", "title");
    data.title = assertNonEmpty(input.title, "title", LIMITS.title);
  }
  if (input.content !== undefined) {
    if (input.content === null) throw badUserInput("content must not be null.", "content");
    data.content = assertNonEmpty(input.content, "content", LIMITS.content);
  }
  if (input.tags !== undefined) {
    if (input.tags === null) throw badUserInput("tags must not be null; use [] to clear.", "tags");
    data.tags = normalizeTags(input.tags);
  }
  if (input.isArchived !== undefined) {
    if (input.isArchived === null) throw badUserInput("isArchived must not be null.", "isArchived");
    data.isArchived = input.isArchived;
  }

  if (Object.keys(data).length === 0) {
    throw badUserInput("updateDocument requires at least one field to update.", "input");
  }

  try {
    return await prisma.document.update({ where: { id: documentId }, data });
  } catch (error) {
    if (isRecordNotFound(error)) throw notFound("Document", documentId);
    throw translatePrismaError(error) ?? error;
  }
}

export async function deleteDocument(prisma: PrismaClient, id: string): Promise<boolean> {
  const documentId = assertUuid(id, "id");
  try {
    await prisma.document.delete({ where: { id: documentId } });
    return true;
  } catch (error) {
    if (isRecordNotFound(error)) throw notFound("Document", documentId);
    throw translatePrismaError(error) ?? error;
  }
}

/**
 * Moves a document to another collection.
 *
 * The target collection is checked first so that moving to a missing collection
 * reports the *collection* as not found; without that, Postgres would raise a
 * foreign key error naming only the constraint.
 */
export async function moveDocument(
  prisma: PrismaClient,
  id: string,
  collectionId: string,
): Promise<Document> {
  const documentId = assertUuid(id, "id");
  const targetId = assertUuid(collectionId, "collectionId");

  const target = await prisma.collection.findUnique({ where: { id: targetId } });
  if (target === null) throw notFound("Collection", targetId);

  try {
    // Moving to the collection a document is already in is a no-op update rather
    // than an error: the caller's intent ("this document belongs there") is satisfied.
    return await prisma.document.update({
      where: { id: documentId },
      data: { collectionId: targetId },
    });
  } catch (error) {
    if (isRecordNotFound(error)) throw notFound("Document", documentId);
    if (isForeignKeyViolation(error)) throw notFound("Collection", targetId);
    throw translatePrismaError(error) ?? error;
  }
}

const isRecordNotFound = (error: unknown): boolean =>
  isPrismaError(error, PrismaErrorCode.RecordNotFound);

const isForeignKeyViolation = (error: unknown): boolean =>
  isPrismaError(error, PrismaErrorCode.ForeignKeyViolation);
