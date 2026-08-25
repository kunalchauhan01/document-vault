import { createLoaders, type GraphQLContext } from "../../../src/context.ts";
import type { Collection, Document, PrismaClient } from "../../../src/generated/prisma/client.ts";

/**
 * A hand-rolled Prisma stand-in for the resolver unit tests.
 *
 * Unit tests here are about resolver and service behaviour -- validation, filter
 * construction, pagination arithmetic, error mapping -- none of which needs a
 * database. Anything that depends on Postgres actually behaving like Postgres is
 * covered by the integration test instead.
 *
 * Every call is recorded, so a test can assert on the query Prisma *would* have
 * received (the `where`, the `take`, the `cursor`) rather than only on the value
 * that came back.
 */

export interface CallRecord {
  model: string;
  method: string;
  args: unknown;
}

type MethodImpl = (args: unknown) => unknown;
type DelegateSpec = Partial<Record<string, MethodImpl>>;

export interface FakePrismaSpec {
  collection?: DelegateSpec;
  document?: DelegateSpec;
}

export interface TestHarness {
  context: GraphQLContext;
  calls: CallRecord[];
  /** Calls made to one delegate method, in order. */
  callsTo(model: "collection" | "document", method: string): CallRecord[];
}

function makeDelegate(model: string, impls: DelegateSpec, calls: CallRecord[]): unknown {
  return new Proxy(
    {},
    {
      get(_target, property) {
        // Never answer to `then`: a delegate must not look like a thenable, or
        // awaiting anything holding one would hang.
        if (typeof property === "symbol" || property === "then") return undefined;

        const method = property;
        return (args: unknown): unknown => {
          calls.push({ model, method, args });
          const impl = impls[method];
          if (impl === undefined) {
            throw new Error(
              `Unexpected call to prisma.${model}.${method}() -- this test did not stub it.`,
            );
          }
          return impl(args);
        };
      },
    },
  );
}

export function createTestHarness(spec: FakePrismaSpec = {}): TestHarness {
  const calls: CallRecord[] = [];

  const fake = {
    collection: makeDelegate("collection", spec.collection ?? {}, calls),
    document: makeDelegate("document", spec.document ?? {}, calls),
  };

  // The one cast in the test suite. A structural Prisma client would have to
  // reproduce every delegate method and its overloads to satisfy the type, which
  // would obscure the handful of calls each test actually cares about.
  const prisma = fake as unknown as PrismaClient;

  return {
    context: { prisma, loaders: createLoaders(prisma) },
    calls,
    callsTo: (model, method) =>
      calls.filter((call) => call.model === model && call.method === method),
  };
}

let sequence = 0;

/** Deterministic, valid UUIDs so tests read as fixtures rather than magic strings. */
export function testUuid(seed: number): string {
  const hex = seed.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${hex}`;
}

export function makeCollection(overrides: Partial<Collection> = {}): Collection {
  sequence += 1;
  return {
    id: testUuid(sequence),
    name: `Collection ${sequence}`,
    slug: `collection-${sequence}`,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

export function makeDocument(overrides: Partial<Document> = {}): Document {
  sequence += 1;
  return {
    id: testUuid(sequence),
    title: `Document ${sequence}`,
    content: "Body text",
    tags: [],
    collectionId: testUuid(1),
    isArchived: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}
