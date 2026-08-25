import { describe, expect, test } from "bun:test";

import { PrismaErrorCode } from "../../src/db/prisma-errors.ts";
import { ErrorCode } from "../../src/errors.ts";
import { mutationResolvers } from "../../src/resolvers/mutation.resolvers.ts";
import { captureError, expectGraphQLError } from "./helpers/expect-error.ts";
import { createTestHarness, makeCollection, makeDocument, testUuid } from "./helpers/fake-prisma.ts";

/** A stand-in for what Prisma throws on a constraint violation. */
function prismaError(code: string, meta?: Record<string, unknown>): Error {
  return Object.assign(new Error(`Prisma error ${code}`), { code, meta });
}

describe("Mutation.createCollection", () => {
  test("stores the trimmed name and slug", async () => {
    const created = makeCollection();
    const harness = createTestHarness({ collection: { create: () => Promise.resolve(created) } });

    expect(
      await mutationResolvers.createCollection(
        undefined,
        { input: { name: "  Meeting Notes  ", slug: "  meeting-notes  " } },
        harness.context,
      ),
    ).toBe(created);

    const args = harness.callsTo("collection", "create")[0]?.args as Record<string, unknown>;
    expect(args["data"]).toEqual({ name: "Meeting Notes", slug: "meeting-notes" });
  });

  test("rejects an empty name", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.createCollection(
          undefined,
          { input: { name: "   ", slug: "valid-slug" } },
          harness.context,
        ),
      { code: ErrorCode.BadUserInput, field: "name" },
    );
  });

  test("rejects a malformed slug", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.createCollection(
          undefined,
          { input: { name: "Valid", slug: "Not A Slug" } },
          harness.context,
        ),
      { code: ErrorCode.BadUserInput, field: "slug" },
    );
  });

  test("reports a duplicate slug as a conflict, not a 500", async () => {
    const harness = createTestHarness({
      collection: {
        create: () => {
          throw prismaError(PrismaErrorCode.UniqueViolation, { target: ["slug"] });
        },
      },
    });

    await expectGraphQLError(
      () =>
        mutationResolvers.createCollection(
          undefined,
          { input: { name: "Duplicate", slug: "meeting-notes" } },
          harness.context,
        ),
      { code: ErrorCode.Conflict, field: "slug" },
    );
  });

  test("rethrows an error it does not recognise rather than mislabelling it", async () => {
    const boom = new Error("connection reset");
    const harness = createTestHarness({
      collection: {
        create: () => {
          throw boom;
        },
      },
    });

    const error = await captureError(() =>
      mutationResolvers.createCollection(
        undefined,
        { input: { name: "Valid", slug: "valid-slug" } },
        harness.context,
      ),
    );
    expect(error).toBe(boom);
  });
});

describe("Mutation.createDocument", () => {
  const collectionId = testUuid(5);

  test("normalises tags and defaults them to an empty list", async () => {
    const created = makeDocument();
    const harness = createTestHarness({ document: { create: () => Promise.resolve(created) } });

    await mutationResolvers.createDocument(
      undefined,
      {
        input: {
          title: " Standup ",
          content: " Notes ",
          tags: ["team", "team", "  "],
          collectionId,
        },
      },
      harness.context,
    );

    const args = harness.callsTo("document", "create")[0]?.args as Record<string, unknown>;
    expect(args["data"]).toEqual({
      title: "Standup",
      content: "Notes",
      tags: ["team"],
      collectionId,
    });
  });

  test("rejects an empty title", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.createDocument(
          undefined,
          { input: { title: "   ", content: "Body", collectionId } },
          harness.context,
        ),
      { code: ErrorCode.BadUserInput, field: "title" },
    );
    expect(harness.calls).toHaveLength(0);
  });

  test("rejects empty content", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.createDocument(
          undefined,
          { input: { title: "Title", content: "   ", collectionId } },
          harness.context,
        ),
      { code: ErrorCode.BadUserInput, field: "content" },
    );
    expect(harness.calls).toHaveLength(0);
  });

  test("turns a foreign key violation into a NOT_FOUND naming the collection", async () => {
    const harness = createTestHarness({
      document: {
        create: () => {
          throw prismaError(PrismaErrorCode.ForeignKeyViolation);
        },
      },
    });

    await expectGraphQLError(
      () =>
        mutationResolvers.createDocument(
          undefined,
          { input: { title: "Title", content: "Body", collectionId } },
          harness.context,
        ),
      { code: ErrorCode.NotFound, messageIncludes: collectionId },
    );
  });
});

describe("Mutation.updateDocument", () => {
  const id = testUuid(9);

  test("updates only the fields that were provided", async () => {
    const harness = createTestHarness({ document: { update: () => Promise.resolve(makeDocument()) } });

    await mutationResolvers.updateDocument(
      undefined,
      { id, input: { title: "  New title  " } },
      harness.context,
    );

    const args = harness.callsTo("document", "update")[0]?.args as Record<string, unknown>;
    expect(args["data"]).toEqual({ title: "New title" });
  });

  test("an empty tag list clears the tags rather than being ignored", async () => {
    const harness = createTestHarness({ document: { update: () => Promise.resolve(makeDocument()) } });

    await mutationResolvers.updateDocument(undefined, { id, input: { tags: [] } }, harness.context);

    const args = harness.callsTo("document", "update")[0]?.args as Record<string, unknown>;
    expect(args["data"]).toEqual({ tags: [] });
  });

  test("isArchived: false is applied rather than skipped as falsy", async () => {
    const harness = createTestHarness({ document: { update: () => Promise.resolve(makeDocument()) } });

    await mutationResolvers.updateDocument(
      undefined,
      { id, input: { isArchived: false } },
      harness.context,
    );

    const args = harness.callsTo("document", "update")[0]?.args as Record<string, unknown>;
    expect(args["data"]).toEqual({ isArchived: false });
  });

  test("rejects an update with no fields instead of issuing a pointless write", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () => mutationResolvers.updateDocument(undefined, { id, input: {} }, harness.context),
      { code: ErrorCode.BadUserInput, field: "input" },
    );
    expect(harness.calls).toHaveLength(0);
  });

  test("rejects an explicit null for a non-nullable column", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.updateDocument(undefined, { id, input: { title: null } }, harness.context),
      { code: ErrorCode.BadUserInput, field: "title" },
    );
  });

  test("rejects an empty title", async () => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.updateDocument(undefined, { id, input: { title: "  " } }, harness.context),
      { code: ErrorCode.BadUserInput, field: "title" },
    );
  });

  test("reports a missing document as NOT_FOUND", async () => {
    const harness = createTestHarness({
      document: {
        update: () => {
          throw prismaError(PrismaErrorCode.RecordNotFound);
        },
      },
    });

    await expectGraphQLError(
      () =>
        mutationResolvers.updateDocument(
          undefined,
          { id, input: { title: "New" } },
          harness.context,
        ),
      { code: ErrorCode.NotFound, messageIncludes: id },
    );
  });
});

describe("Mutation.deleteDocument", () => {
  test("returns true once the row is gone", async () => {
    const harness = createTestHarness({ document: { delete: () => Promise.resolve(makeDocument()) } });

    expect(
      await mutationResolvers.deleteDocument(undefined, { id: testUuid(11) }, harness.context),
    ).toBe(true);
  });

  test("deleting an unknown document is an error, not a silent success", async () => {
    const id = testUuid(12);
    const harness = createTestHarness({
      document: {
        delete: () => {
          throw prismaError(PrismaErrorCode.RecordNotFound);
        },
      },
    });

    await expectGraphQLError(
      () => mutationResolvers.deleteDocument(undefined, { id }, harness.context),
      { code: ErrorCode.NotFound, messageIncludes: id },
    );
  });
});

describe("Mutation.moveDocument", () => {
  const id = testUuid(20);
  const collectionId = testUuid(21);

  test("reassigns the document to the target collection", async () => {
    const moved = makeDocument({ collectionId });
    const harness = createTestHarness({
      collection: { findUnique: () => Promise.resolve(makeCollection({ id: collectionId })) },
      document: { update: () => Promise.resolve(moved) },
    });

    expect(
      await mutationResolvers.moveDocument(undefined, { id, collectionId }, harness.context),
    ).toBe(moved);

    const args = harness.callsTo("document", "update")[0]?.args as Record<string, unknown>;
    expect(args["where"]).toEqual({ id });
    expect(args["data"]).toEqual({ collectionId });
  });

  test("checks the target collection first, so a missing target names the collection", async () => {
    const harness = createTestHarness({
      collection: { findUnique: () => Promise.resolve(null) },
    });

    await expectGraphQLError(
      () => mutationResolvers.moveDocument(undefined, { id, collectionId }, harness.context),
      { code: ErrorCode.NotFound, messageIncludes: collectionId },
    );
    expect(harness.callsTo("document", "update")).toHaveLength(0);
  });

  test("reports a missing document as NOT_FOUND", async () => {
    const harness = createTestHarness({
      collection: { findUnique: () => Promise.resolve(makeCollection({ id: collectionId })) },
      document: {
        update: () => {
          throw prismaError(PrismaErrorCode.RecordNotFound);
        },
      },
    });

    await expectGraphQLError(
      () => mutationResolvers.moveDocument(undefined, { id, collectionId }, harness.context),
      { code: ErrorCode.NotFound, messageIncludes: id },
    );
  });

  test.each([
    ["id", "not-a-uuid", testUuid(21)],
    ["collectionId", testUuid(20), "not-a-uuid"],
  ])("rejects a malformed %s", async (field, documentId, targetId) => {
    const harness = createTestHarness();

    await expectGraphQLError(
      () =>
        mutationResolvers.moveDocument(
          undefined,
          { id: documentId, collectionId: targetId },
          harness.context,
        ),
      { code: ErrorCode.BadUserInput, field },
    );
    expect(harness.calls).toHaveLength(0);
  });
});
