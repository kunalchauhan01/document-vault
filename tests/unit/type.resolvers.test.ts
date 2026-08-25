import { describe, expect, test } from "bun:test";

import {
  collectionResolvers,
  documentConnectionResolvers,
  documentResolvers,
} from "../../src/resolvers/type.resolvers.ts";
import { createTestHarness, makeCollection, makeDocument, testUuid } from "./helpers/fake-prisma.ts";

describe("Collection.documents", () => {
  test("scopes the query to the parent collection", async () => {
    const parent = makeCollection();
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await collectionResolvers.documents(parent, {}, harness.context);

    const args = harness.callsTo("document", "findMany")[0]?.args as Record<string, unknown>;
    expect(args["where"]).toEqual({ collectionId: parent.id });
  });

  test("still accepts search and archived filters on the nested field", async () => {
    const parent = makeCollection();
    const harness = createTestHarness({ document: { findMany: () => Promise.resolve([]) } });

    await collectionResolvers.documents(parent, { search: "notes", isArchived: false }, harness.context);

    const where = (harness.callsTo("document", "findMany")[0]?.args as Record<string, unknown>)[
      "where"
    ] as Record<string, unknown>;
    expect(where["collectionId"]).toBe(parent.id);
    expect(where["isArchived"]).toBe(false);
    expect(where["OR"]).toBeDefined();
  });
});

describe("Document.collection", () => {
  test("batches one query for many documents rather than one query each", async () => {
    const first = makeCollection();
    const second = makeCollection();
    const harness = createTestHarness({
      collection: { findMany: () => Promise.resolve([first, second]) },
    });

    const documents = [
      makeDocument({ collectionId: first.id }),
      makeDocument({ collectionId: second.id }),
      // Two documents in the same collection: the loader should de-duplicate the key.
      makeDocument({ collectionId: first.id }),
    ];

    const resolved = await Promise.all(
      documents.map((document) => documentResolvers.collection(document, undefined, harness.context)),
    );

    expect(resolved).toEqual([first, second, first]);
    expect(harness.callsTo("collection", "findMany")).toHaveLength(1);

    const args = harness.callsTo("collection", "findMany")[0]?.args as Record<string, unknown>;
    expect(args["where"]).toEqual({ id: { in: [first.id, second.id] } });
  });

  test("a dangling reference fails only that field, not the whole batch", async () => {
    const known = makeCollection();
    const harness = createTestHarness({
      collection: { findMany: () => Promise.resolve([known]) },
    });

    const good = documentResolvers.collection(
      makeDocument({ collectionId: known.id }),
      undefined,
      harness.context,
    );
    const dangling = documentResolvers.collection(
      makeDocument({ collectionId: testUuid(777) }),
      undefined,
      harness.context,
    );

    // Settled together: both come from the same batch, so awaiting them in
    // sequence would leave one rejection unobserved while the other is pending.
    const [first, second] = await Promise.allSettled([good, dangling]);

    expect(first).toEqual({ status: "fulfilled", value: known });
    expect(second?.status).toBe("rejected");
    expect(harness.callsTo("collection", "findMany")).toHaveLength(1);
  });
});

describe("DocumentConnection.totalCount", () => {
  test("runs the deferred count", async () => {
    let calls = 0;
    const source = {
      nodes: [],
      pageInfo: { hasNextPage: false, endCursor: null },
      totalCount: () => {
        calls += 1;
        return Promise.resolve(42);
      },
    };

    expect(await documentConnectionResolvers.totalCount(source)).toBe(42);
    expect(calls).toBe(1);
  });
});
