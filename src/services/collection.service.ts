import { translatePrismaError } from "../db/prisma-errors.ts";
import { notFound } from "../errors.ts";
import type { Collection, PrismaClient } from "../generated/prisma/client.ts";
import type { CreateCollectionInput } from "../schema/types.ts";
import { assertNonEmpty, assertSlug, assertUuid, LIMITS } from "../validation.ts";

/**
 * Collection reads and writes.
 *
 * Resolvers stay thin translation layers over these functions: validation and
 * persistence live here, which keeps the same rules in force no matter which
 * resolver or test calls in.
 */

export function listCollections(prisma: PrismaClient): Promise<Collection[]> {
  return prisma.collection.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

export function findCollection(prisma: PrismaClient, id: string): Promise<Collection | null> {
  return prisma.collection.findUnique({ where: { id: assertUuid(id, "id") } });
}

/** Like {@link findCollection} but raises NOT_FOUND instead of returning null. */
export async function requireCollection(
  prisma: PrismaClient,
  id: string,
  field = "collectionId",
): Promise<Collection> {
  const collectionId = assertUuid(id, field);
  const collection = await prisma.collection.findUnique({ where: { id: collectionId } });
  if (collection === null) {
    throw notFound("Collection", collectionId);
  }
  return collection;
}

export async function createCollection(
  prisma: PrismaClient,
  input: CreateCollectionInput,
): Promise<Collection> {
  const name = assertNonEmpty(input.name, "name", LIMITS.collectionName);
  const slug = assertSlug(input.slug);

  try {
    return await prisma.collection.create({ data: { name, slug } });
  } catch (error) {
    // A duplicate slug is a CONFLICT, not a 500. Letting Postgres' unique index be
    // the authority also avoids a check-then-insert race between two callers.
    throw translatePrismaError(error) ?? error;
  }
}

/** Batch fetch for the per-request DataLoader behind `Document.collection`. */
export function findCollectionsByIds(
  prisma: PrismaClient,
  ids: readonly string[],
): Promise<Collection[]> {
  return prisma.collection.findMany({ where: { id: { in: [...ids] } } });
}
