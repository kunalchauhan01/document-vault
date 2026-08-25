import { describe, expect, test } from "bun:test";

import { ErrorCode } from "../../src/errors.ts";
import { queryResolvers } from "../../src/resolvers/query.resolvers.ts";
import { LIMITS } from "../../src/validation.ts";
import { expectGraphQLError } from "./helpers/expect-error.ts";
import { createTestHarness, makeCollection, makeDocument, testUuid } from "./helpers/fake-prisma.ts";

/** The `where`/`take`/`cursor` Prisma was asked for, for assertions on query shape. */
function findManyArgs(harness: ReturnType<typeof createTestHarness>): Record<string, unknown> {
  const call = harness.callsTo("document", "findMany")[0];
  expect(call).toBeDefined();
  return call?.args as Record<string, unknown>;
}

describe("Query.collections", () => {
  test("returns every collection, newest first", async () => {
    const rows = [makeCollection(), makeCollection()];
    const harness = createTestHarness({ collection: { findMany: () => Promise.resolve(rows) } });

    expect(await queryResolvers.collections(undefined, undefined, harness.context)).toBe(rows);

    const args = harness.callsTo("collection", "findMany")[0]?.args as Record<string, unknown>;
    expect(args["orderBy"]).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
  });
});

describe("Query.collection", () => {
  test("looks the collection up by id", async () => {
    const collection = makeCollection();
    const harness = createTestHarness({
      collection: { findUnique: () => Promise.resolve(collection) },
    });

    expect(await queryResolvers.collection(undefined, { id: collection.id }, harness.context)).toBe(
      collection,
    );
  });

  test("resolves to null for an unknown id -- absence is a normal answer, not an error", async () => {
    const harness = createTestHarness({ collection: { findUnique: () => Promise.resolve(null) } });

    expect(
      await queryResolvers.collection(undefined, { id: testUuid(99) }, harness.context),
    ).toBeNull();
  });

  test("rejects a malformed id before touching the database", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () => queryResolvers.collection(undefined, { id: "not-a-uuid" }, harness.context),
      { code: ErrorCode.BadUserInput, field: "id" },
    );
    expect(harness.calls).toHaveLength(0);
  });
});

describe("Query.documents", () => {
  test("applies no filters when no arguments are given", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, {}, harness.context);

    expect(findManyArgs(harness)["where"]).toEqual({});
  });

  test("searches title OR content, case-insensitively", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, { search: "  graphql  " }, harness.context);

    expect(findManyArgs(harness)["where"]).toEqual({
      OR: [
        { title: { contains: "graphql", mode: "insensitive" } },
        { content: { contains: "graphql", mode: "insensitive" } },
      ],
    });
  });

  test("escapes LIKE wildcards so a search for %% matches a literal percent sign", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, { search: "100%_off\\" }, harness.context);

    expect(findManyArgs(harness)["where"]).toEqual({
      OR: [
        { title: { contains: "100\\%\\_off\\\\", mode: "insensitive" } },
        { content: { contains: "100\\%\\_off\\\\", mode: "insensitive" } },
      ],
    });
  });

  test("combines collection and archived filters with the search", async () => {
    const collectionId = testUuid(3);
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(
      undefined,
      { collectionId, isArchived: true, search: "notes" },
      harness.context,
    );

    const where = findManyArgs(harness)["where"] as Record<string, unknown>;
    expect(where["collectionId"]).toBe(collectionId);
    expect(where["isArchived"]).toBe(true);
    expect(where["OR"]).toBeDefined();
  });

  test("isArchived: false filters for unarchived rather than being ignored as falsy", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, { isArchived: false }, harness.context);

    expect(findManyArgs(harness)["where"]).toEqual({ isArchived: false });
  });

  test("over-fetches by one row to decide hasNextPage in a single query", async () => {
    const rows = Array.from({ length: 4 }, () => makeDocument());
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve(rows) } });

    const connection = await queryResolvers.documents(undefined, { take: 3 }, harness.context);

    expect(findManyArgs(harness)["take"]).toBe(4);
    expect(connection.nodes).toHaveLength(3);
    expect(connection.pageInfo.hasNextPage).toBe(true);
    expect(connection.pageInfo.endCursor).toBe(rows[2]?.id ?? null);
  });

  test("reports no next page when the extra row is absent", async () => {
    const rows = Array.from({ length: 2 }, () => makeDocument());
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve(rows) } });

    const connection = await queryResolvers.documents(undefined, { take: 3 }, harness.context);

    expect(connection.nodes).toHaveLength(2);
    expect(connection.pageInfo.hasNextPage).toBe(false);
    expect(connection.pageInfo.endCursor).toBe(rows[1]?.id ?? null);
  });

  test("an empty page has a null cursor, so a client stops rather than re-requesting", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    const connection = await queryResolvers.documents(undefined, {}, harness.context);

    expect(connection.nodes).toEqual([]);
    expect(connection.pageInfo).toEqual({ hasNextPage: false, endCursor: null });
  });

  test("skips the cursor row itself so pages do not overlap", async () => {
    const cursor = testUuid(42);
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, { cursor }, harness.context);

    const args = findManyArgs(harness);
    expect(args["cursor"]).toEqual({ id: cursor });
    expect(args["skip"]).toBe(1);
  });

  test("sends no cursor or skip on the first page", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, {}, harness.context);

    const args = findManyArgs(harness);
    expect(args["cursor"]).toBeUndefined();
    expect(args["skip"]).toBeUndefined();
  });

  test("orders by createdAt then id, so ties have a deterministic order", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, {}, harness.context);

    expect(findManyArgs(harness)["orderBy"]).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
  });

  test("defaults the page size", async () => {
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await queryResolvers.documents(undefined, {}, harness.context);

    expect(findManyArgs(harness)["take"]).toBe(LIMITS.take.default + 1);
  });

  test("rejects an out-of-range take", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () => queryResolvers.documents(undefined, { take: LIMITS.take.max + 1 }, harness.context),
      { code: ErrorCode.BadUserInput, field: "take" },
    );
    expect(harness.calls).toHaveLength(0);
  });

  test("does not count unless totalCount is selected", async () => {
    const harness = createTestHarness({
      document: { findMany: () => Promise.resolve([]), count: () => Promise.resolve(7) },
    });

    const connection = await queryResolvers.documents(undefined, {}, harness.context);
    expect(harness.callsTo("document", "count")).toHaveLength(0);

    expect(await connection.totalCount()).toBe(7);
    expect(harness.callsTo("document", "count")).toHaveLength(1);
  });

  test("counts with the same filters as the page, ignoring pagination", async () => {
    const harness = createTestHarness({
      document: { findMany: () => Promise.resolve([]), count: () => Promise.resolve(0) },
    });

    const connection = await queryResolvers.documents(
      undefined,
      { search: "notes", take: 5 },
      harness.context,
    );
    await connection.totalCount();

    const countArgs = harness.callsTo("document", "count")[0]?.args as Record<string, unknown>;
    expect(countArgs["where"]).toEqual(findManyArgs(harness)["where"]);
    expect(countArgs["take"]).toBeUndefined();
  });
});
