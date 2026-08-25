import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { ErrorCode } from "../../src/errors.ts";
import { createTestServer, expectData, firstError, type TestServer } from "./helpers/test-server.ts";

/**
 * Integration tests: real GraphQL operations, real Prisma client, real Postgres.
 *
 * These cover what unit tests deliberately cannot -- that the SDL, the resolvers
 * and the migrated schema actually agree, that cursor pagination holds up against
 * Postgres' ordering rather than against an array in memory, and that a rejected
 * input comes back as a GraphQL error with a code rather than a 500.
 */

let server: TestServer;

beforeAll(() => {
  server = createTestServer();
});

afterAll(async () => {
  await server.dispose();
});

beforeEach(async () => {
  await server.reset();
});

const CREATE_COLLECTION = /* GraphQL */ `
  mutation CreateCollection($input: CreateCollectionInput!) {
    createCollection(input: $input) {
      id
      name
      slug
      createdAt
    }
  }
`;

const CREATE_DOCUMENT = /* GraphQL */ `
  mutation CreateDocument($input: CreateDocumentInput!) {
    createDocument(input: $input) {
      id
      title
      content
      tags
      isArchived
      collectionId
    }
  }
`;

interface CollectionShape {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

interface DocumentShape {
  id: string;
  title: string;
  content: string;
  tags: string[];
  isArchived: boolean;
  collectionId: string;
}

async function createCollection(name: string, slug: string): Promise<CollectionShape> {
  const response = await server.execute<{ createCollection: CollectionShape }>(CREATE_COLLECTION, {
    input: { name, slug },
  });
  return expectData(response).createCollection;
}

async function createDocument(
  input: { title: string; content: string; collectionId: string; tags?: string[] },
): Promise<DocumentShape> {
  const response = await server.execute<{ createDocument: DocumentShape }>(CREATE_DOCUMENT, {
    input,
  });
  return expectData(response).createDocument;
}

/**
 * Seeds directly through Prisma so `createdAt` can be controlled. Ordering and
 * cursor behaviour are only meaningfully testable with known timestamps -- rows
 * created through the API would all land in the same millisecond.
 */
async function seedDocuments(
  collectionId: string,
  entries: { title: string; content?: string; createdAt: Date; isArchived?: boolean }[],
): Promise<void> {
  for (const entry of entries) {
    await server.prisma.document.create({
      data: {
        title: entry.title,
        content: entry.content ?? "Body text",
        collectionId,
        createdAt: entry.createdAt,
        isArchived: entry.isArchived ?? false,
      },
    });
  }
}

describe("collections and documents end to end", () => {
  test("creates a collection and reads it back with its nested documents", async () => {
    const collection = await createCollection("Meeting Notes", "meeting-notes");
    await createDocument({
      title: "Standup",
      content: "Discussed the GraphQL API",
      collectionId: collection.id,
      tags: ["team", "team", "   "],
    });

    const response = await server.execute<{
      collection: {
        id: string;
        name: string;
        documents: { nodes: { title: string; tags: string[] }[]; totalCount: number };
      } | null;
    }>(
      /* GraphQL */ `
        query ($id: ID!) {
          collection(id: $id) {
            id
            name
            documents {
              totalCount
              nodes {
                title
                tags
              }
            }
          }
        }
      `,
      { id: collection.id },
    );

    const data = expectData(response);
    expect(data.collection?.name).toBe("Meeting Notes");
    expect(data.collection?.documents.totalCount).toBe(1);
    // Tags survived normalisation on the way in and round-tripped through text[].
    expect(data.collection?.documents.nodes[0]?.tags).toEqual(["team"]);
  });

  test("collection(id) is null for an id that does not exist", async () => {
    const response = await server.execute<{ collection: unknown }>(
      /* GraphQL */ `
        query ($id: ID!) {
          collection(id: $id) {
            id
          }
        }
      `,
      { id: "00000000-0000-4000-8000-000000000000" },
    );

    expect(expectData(response).collection).toBeNull();
  });

  test("moves a document between collections and leaves the source empty", async () => {
    const inbox = await createCollection("Inbox", "inbox");
    const archive = await createCollection("Archive", "archive");
    const document = await createDocument({
      title: "Q3 plan",
      content: "Roadmap",
      collectionId: inbox.id,
    });

    const moved = await server.execute<{ moveDocument: { id: string; collectionId: string } }>(
      /* GraphQL */ `
        mutation ($id: ID!, $collectionId: ID!) {
          moveDocument(id: $id, collectionId: $collectionId) {
            id
            collectionId
          }
        }
      `,
      { id: document.id, collectionId: archive.id },
    );

    expect(expectData(moved).moveDocument.collectionId).toBe(archive.id);

    const counts = await server.execute<{
      inbox: { documents: { totalCount: number } } | null;
      archive: { documents: { totalCount: number } } | null;
    }>(
      /* GraphQL */ `
        query ($inboxId: ID!, $archiveId: ID!) {
          inbox: collection(id: $inboxId) {
            documents {
              totalCount
            }
          }
          archive: collection(id: $archiveId) {
            documents {
              totalCount
            }
          }
        }
      `,
      { inboxId: inbox.id, archiveId: archive.id },
    );

    const data = expectData(counts);
    expect(data.inbox?.documents.totalCount).toBe(0);
    expect(data.archive?.documents.totalCount).toBe(1);
  });

  test("deleting a collection cascades to its documents", async () => {
    const collection = await createCollection("Temporary", "temporary");
    await createDocument({ title: "Scratch", content: "Notes", collectionId: collection.id });

    await server.prisma.collection.delete({ where: { id: collection.id } });

    const response = await server.execute<{ documents: { totalCount: number } }>(
      /* GraphQL */ `
        query {
          documents {
            totalCount
          }
        }
      `,
    );

    expect(expectData(response).documents.totalCount).toBe(0);
  });
});

describe("search and filters", () => {
  const DOCUMENTS_QUERY = /* GraphQL */ `
    query ($collectionId: ID, $search: String, $isArchived: Boolean) {
      documents(collectionId: $collectionId, search: $search, isArchived: $isArchived) {
        totalCount
        nodes {
          title
        }
      }
    }
  `;

  interface DocumentsResult {
    documents: { totalCount: number; nodes: { title: string }[] };
  }

  async function titles(variables: Record<string, unknown>): Promise<string[]> {
    const response = await server.execute<DocumentsResult>(DOCUMENTS_QUERY, variables);
    return expectData(response).documents.nodes.map((node) => node.title);
  }

  test("matches a substring of the title or of the content, case-insensitively", async () => {
    const collection = await createCollection("Notes", "notes");
    await createDocument({
      title: "GraphQL schema design",
      content: "Nothing to see here",
      collectionId: collection.id,
    });
    await createDocument({
      title: "Unrelated title",
      content: "A paragraph mentioning graphql in passing",
      collectionId: collection.id,
    });
    await createDocument({
      title: "Kitchen renovation",
      content: "Tiles and paint",
      collectionId: collection.id,
    });

    expect(await titles({ search: "GRAPHQL" })).toHaveLength(2);
    // A substring rather than a prefix or a whole word.
    expect(await titles({ search: "chem" })).toEqual(["GraphQL schema design"]);
    expect(await titles({ search: "nothing at all" })).toEqual([]);
  });

  test("filters by collection and by archived state, together and separately", async () => {
    const work = await createCollection("Work", "work");
    const personal = await createCollection("Personal", "personal");

    await seedDocuments(work.id, [
      { title: "Work active", createdAt: new Date("2026-01-03T00:00:00Z") },
      { title: "Work archived", createdAt: new Date("2026-01-02T00:00:00Z"), isArchived: true },
    ]);
    await seedDocuments(personal.id, [
      { title: "Personal active", createdAt: new Date("2026-01-01T00:00:00Z") },
    ]);

    expect(await titles({})).toEqual(["Work active", "Work archived", "Personal active"]);
    expect(await titles({ collectionId: work.id })).toEqual(["Work active", "Work archived"]);
    expect(await titles({ isArchived: true })).toEqual(["Work archived"]);
    expect(await titles({ collectionId: work.id, isArchived: false })).toEqual(["Work active"]);
  });

  test("treats % and _ as literal characters, not as SQL wildcards", async () => {
    const collection = await createCollection("Notes", "notes");
    await createDocument({ title: "100% cotton", content: "Body", collectionId: collection.id });
    await createDocument({ title: "a_b naming", content: "Body", collectionId: collection.id });
    await createDocument({ title: "plain title", content: "Body", collectionId: collection.id });

    // Without escaping, each of these would match all three rows.
    expect(await titles({ search: "%" })).toEqual(["100% cotton"]);
    expect(await titles({ search: "_" })).toEqual(["a_b naming"]);
    expect(await titles({ search: "0% co" })).toEqual(["100% cotton"]);
  });

  test("an empty search string is ignored rather than matching nothing", async () => {
    const collection = await createCollection("Notes", "notes");
    await createDocument({ title: "Only document", content: "Body", collectionId: collection.id });

    expect(await titles({ search: "" })).toEqual(["Only document"]);
    expect(await titles({ search: "   " })).toEqual(["Only document"]);
  });
});

describe("cursor pagination", () => {
  const PAGE_QUERY = /* GraphQL */ `
    query ($take: Int, $cursor: ID) {
      documents(take: $take, cursor: $cursor) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          title
        }
      }
    }
  `;

  interface PageResult {
    documents: {
      totalCount: number;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: { id: string; title: string }[];
    };
  }

  async function page(take: number, cursor?: string): Promise<PageResult["documents"]> {
    const response = await server.execute<PageResult>(PAGE_QUERY, { take, cursor });
    return expectData(response).documents;
  }

  test("walks every row exactly once with no overlap and no gaps", async () => {
    const collection = await createCollection("Journal", "journal");
    await seedDocuments(
      collection.id,
      Array.from({ length: 7 }, (_value, index) => ({
        title: `Entry ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, index + 1)),
      })),
    );

    const seen: string[] = [];
    let cursor: string | undefined;
    let guard = 0;

    for (;;) {
      const result = await page(3, cursor);
      seen.push(...result.nodes.map((node) => node.title));
      if (!result.pageInfo.hasNextPage) break;
      cursor = result.pageInfo.endCursor ?? undefined;
      guard += 1;
      expect(guard).toBeLessThan(10);
    }

    // Newest first, and every entry seen exactly once.
    expect(seen).toEqual(["Entry 6", "Entry 5", "Entry 4", "Entry 3", "Entry 2", "Entry 1", "Entry 0"]);
    expect(new Set(seen).size).toBe(7);
  });

  test("hasNextPage is false on an exactly-full final page", async () => {
    const collection = await createCollection("Journal", "journal");
    await seedDocuments(
      collection.id,
      Array.from({ length: 4 }, (_value, index) => ({
        title: `Entry ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, index + 1)),
      })),
    );

    const first = await page(2);
    expect(first.pageInfo.hasNextPage).toBe(true);

    const second = await page(2, first.pageInfo.endCursor ?? undefined);
    expect(second.nodes).toHaveLength(2);
    expect(second.pageInfo.hasNextPage).toBe(false);
  });

  test("documents sharing a createdAt still paginate without skips or repeats", async () => {
    const collection = await createCollection("Bulk import", "bulk-import");
    const sameInstant = new Date("2026-02-01T12:00:00.000Z");
    await seedDocuments(
      collection.id,
      Array.from({ length: 5 }, (_value, index) => ({
        title: `Imported ${index}`,
        createdAt: sameInstant,
      })),
    );

    const first = await page(2);
    const second = await page(2, first.pageInfo.endCursor ?? undefined);
    const third = await page(2, second.pageInfo.endCursor ?? undefined);

    const ids = [...first.nodes, ...second.nodes, ...third.nodes].map((node) => node.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(third.pageInfo.hasNextPage).toBe(false);
  });

  test("totalCount ignores pagination", async () => {
    const collection = await createCollection("Journal", "journal");
    await seedDocuments(
      collection.id,
      Array.from({ length: 5 }, (_value, index) => ({
        title: `Entry ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, index + 1)),
      })),
    );

    const result = await page(2);
    expect(result.nodes).toHaveLength(2);
    expect(result.totalCount).toBe(5);
  });
});

describe("errors reach the client as GraphQL errors, not 500s", () => {
  test("rejects an empty title with BAD_USER_INPUT naming the field", async () => {
    const collection = await createCollection("Notes", "notes");

    const response = await server.execute(CREATE_DOCUMENT, {
      input: { title: "   ", content: "Body", collectionId: collection.id },
    });

    const error = firstError(response);
    expect(error.extensions?.["code"]).toBe(ErrorCode.BadUserInput);
    expect(error.extensions?.["field"]).toBe("title");
    expect(error.message).toContain("must not be empty");
  });

  test("rejects empty content", async () => {
    const collection = await createCollection("Notes", "notes");

    const response = await server.execute(CREATE_DOCUMENT, {
      input: { title: "Title", content: "", collectionId: collection.id },
    });

    expect(firstError(response).extensions?.["field"]).toBe("content");
  });

  test("rejects a malformed slug", async () => {
    const response = await server.execute(CREATE_COLLECTION, {
      input: { name: "Bad slug", slug: "Not A Slug" },
    });

    const error = firstError(response);
    expect(error.extensions?.["code"]).toBe(ErrorCode.BadUserInput);
    expect(error.extensions?.["field"]).toBe("slug");
  });

  test("reports a duplicate slug as CONFLICT, driven by the unique index", async () => {
    await createCollection("First", "duplicate-slug");

    const response = await server.execute(CREATE_COLLECTION, {
      input: { name: "Second", slug: "duplicate-slug" },
    });

    const error = firstError(response);
    expect(error.extensions?.["code"]).toBe(ErrorCode.Conflict);
    expect(error.extensions?.["field"]).toBe("slug");
  });

  test("reports a missing collection as NOT_FOUND rather than a constraint error", async () => {
    const response = await server.execute(CREATE_DOCUMENT, {
      input: {
        title: "Orphan",
        content: "Body",
        collectionId: "00000000-0000-4000-8000-000000000000",
      },
    });

    expect(firstError(response).extensions?.["code"]).toBe(ErrorCode.NotFound);
  });

  test("rejects a malformed id instead of letting the driver fail", async () => {
    const response = await server.execute(
      /* GraphQL */ `
        query ($id: ID!) {
          collection(id: $id) {
            id
          }
        }
      `,
      { id: "definitely-not-a-uuid" },
    );

    const error = firstError(response);
    expect(error.extensions?.["code"]).toBe(ErrorCode.BadUserInput);
    // Crucially not the opaque message Yoga substitutes for an unexpected failure.
    expect(error.message).not.toContain("Unexpected error");
  });

  test("rejects an update that changes nothing", async () => {
    const collection = await createCollection("Notes", "notes");
    const document = await createDocument({
      title: "Title",
      content: "Body",
      collectionId: collection.id,
    });

    const response = await server.execute(
      /* GraphQL */ `
        mutation ($id: ID!) {
          updateDocument(id: $id, input: {}) {
            id
          }
        }
      `,
      { id: document.id },
    );

    expect(firstError(response).extensions?.["code"]).toBe(ErrorCode.BadUserInput);
  });

  test("deleting a document twice reports NOT_FOUND the second time", async () => {
    const collection = await createCollection("Notes", "notes");
    const document = await createDocument({
      title: "Title",
      content: "Body",
      collectionId: collection.id,
    });

    const DELETE = /* GraphQL */ `
      mutation ($id: ID!) {
        deleteDocument(id: $id)
      }
    `;

    const first = await server.execute<{ deleteDocument: boolean }>(DELETE, { id: document.id });
    expect(expectData(first).deleteDocument).toBe(true);

    const second = await server.execute(DELETE, { id: document.id });
    expect(firstError(second).extensions?.["code"]).toBe(ErrorCode.NotFound);
  });

  test("archiving and unarchiving round-trips through updateDocument", async () => {
    const collection = await createCollection("Notes", "notes");
    const document = await createDocument({
      title: "Title",
      content: "Body",
      collectionId: collection.id,
    });

    const UPDATE = /* GraphQL */ `
      mutation ($id: ID!, $input: UpdateDocumentInput!) {
        updateDocument(id: $id, input: $input) {
          isArchived
          title
        }
      }
    `;

    const archived = await server.execute<{ updateDocument: { isArchived: boolean; title: string } }>(
      UPDATE,
      { id: document.id, input: { isArchived: true } },
    );
    expect(expectData(archived).updateDocument.isArchived).toBe(true);
    // A partial update leaves untouched fields alone.
    expect(expectData(archived).updateDocument.title).toBe("Title");

    const restored = await server.execute<{ updateDocument: { isArchived: boolean } }>(UPDATE, {
      id: document.id,
      input: { isArchived: false },
    });
    expect(expectData(restored).updateDocument.isArchived).toBe(false);
  });
});
