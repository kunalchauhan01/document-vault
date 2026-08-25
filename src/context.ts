import DataLoader from "dataloader";

import type { Collection, PrismaClient } from "./generated/prisma/client.ts";
import { findCollectionsByIds } from "./services/collection.service.ts";

/**
 * Per-request loaders.
 *
 * `Document.collection` is the one field that would otherwise issue a query per
 * document -- selecting it over a page of 20 documents means 20 round trips. The
 * loader batches those into a single `WHERE id IN (...)`.
 *
 * These are built fresh for every request. That matters: a loader is a
 * request-scoped batching and de-duplication buffer, not a cache. Sharing one
 * across requests would serve stale rows, which is a different thing from the
 * caching layer this project deliberately leaves out.
 */
export interface Loaders {
  collectionById: DataLoader<string, Collection>;
}

export interface GraphQLContext {
  prisma: PrismaClient;
  loaders: Loaders;
}

export function createLoaders(prisma: PrismaClient): Loaders {
  return {
    collectionById: new DataLoader<string, Collection>(async (ids) => {
      const rows = await findCollectionsByIds(prisma, ids);
      const byId = new Map(rows.map((row) => [row.id, row]));
      // DataLoader requires one entry per requested key, in order. A missing row
      // yields an Error for that key only, so one dangling reference cannot fail
      // the whole batch.
      return ids.map(
        (id) => byId.get(id) ?? new Error(`Collection with id "${id}" was not found.`),
      );
    }),
  };
}

export function createContextFactory(prisma: PrismaClient): () => GraphQLContext {
  return () => ({ prisma, loaders: createLoaders(prisma) });
}
