# Document Vault

A GraphQL API for organising documents into collections, built with **Bun**, **TypeScript**, **GraphQL Yoga** (schema-first), **PostgreSQL** and **Prisma**.

---

## Setup

Requires [Bun](https://bun.sh) and Docker.

```bash
docker compose up -d && bun install && bun run gendb && bun run dev
```

That is the whole setup. `bun install` copies `.env.example` to `.env` for you (see `scripts/ensure-env.ts`), and the defaults there match the credentials in `docker-compose.yml`, so nothing needs editing.

GraphiQL is then at **http://localhost:4000/graphql**.

### Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | Start the server with hot reload |
| `bun run gendb` | Generate the Prisma client and apply migrations |
| `bun run lint` | ESLint, type-aware |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run test` | Unit tests (no database needed) |
| `bun run test:integration` | Integration tests against the Dockerized Postgres |
| `bun run sanity` | **lint + typecheck + all tests in one command** |

---

## The API

```graphql
type Query {
  collections: [Collection!]!
  collection(id: ID!): Collection
  documents(collectionId: ID, search: String, isArchived: Boolean, take: Int, cursor: ID): DocumentConnection!
}

type Mutation {
  createCollection(input: CreateCollectionInput!): Collection!
  createDocument(input: CreateDocumentInput!): Document!
  updateDocument(id: ID!, input: UpdateDocumentInput!): Document!
  deleteDocument(id: ID!): Boolean!
  moveDocument(id: ID!, collectionId: ID!): Document!
}
```

The full SDL is in [`src/schema/schema.graphql`](src/schema/schema.graphql) and is the source of truth — it is read from disk at startup rather than inlined as a template literal.

### A few operations

Create a collection and a document in it:

```graphql
mutation {
  createCollection(input: { name: "Meeting Notes", slug: "meeting-notes" }) {
    id
    slug
  }
}

mutation {
  createDocument(
    input: {
      title: "Standup 2026-08-25"
      content: "Discussed the GraphQL API"
      tags: ["team", "standup"]
      collectionId: "<collection id>"
    }
  ) {
    id
    tags
  }
}
```

Fetch a collection with its nested documents:

```graphql
query {
  collection(id: "<collection id>") {
    name
    documents(take: 10) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { id title tags isArchived }
    }
  }
}
```

Search and filter, then page through the results:

```graphql
query {
  documents(search: "graphql", isArchived: false, take: 20) {
    pageInfo { hasNextPage endCursor }
    nodes { id title }
  }
}
```

Pass the `endCursor` back as `cursor` for the next page.

---

## Design decisions

### Layering

`resolvers → services → Prisma`. Resolvers are thin argument-shape translators; validation and persistence live in the services. The point is that the same rules hold whichever entry point is used — `Collection.documents` and `Query.documents` share one code path, so a filter cannot behave differently depending on how it was reached.

### Cursor pagination

`documents` fetches `take + 1` rows and discards the extra. That makes `hasNextPage` exact in a single query rather than a guess or a second round trip.

Ordering is `createdAt DESC, id DESC`. The `id` tiebreaker is load-bearing rather than decorative: `createdAt` has millisecond precision, so two documents written in the same millisecond would otherwise have an undefined relative order, and a cursor pointing at one of them could skip or repeat the other. There is an integration test that seeds five documents sharing one timestamp and walks three pages to prove every row is seen exactly once.

Cursor pagination was chosen over `offset`/`limit` for the usual reason: with offsets, a row inserted while a client is paginating shifts everything after it, so the client silently sees a duplicate or misses an item.

### Errors

Every failure a client can cause is a real `GraphQLError` carrying `extensions.code` — `BAD_USER_INPUT`, `NOT_FOUND` or `CONFLICT` — and, where it helps, the offending `field`. Clients branch on codes rather than parsing message strings. Anything that is *not* one of those is a bug on our side, and Yoga masks it, so an unexpected failure cannot leak a stack trace or a connection string.

Two details worth calling out:

- **Ids are validated before they reach Postgres.** Without that, a malformed UUID surfaces as a driver-level error the client cannot act on.
- **Writes let Postgres be the authority on existence.** Checking "does it exist?" and then writing is a race — the row can be deleted in between. Instead the write goes ahead and Prisma's error codes are mapped back to `NOT_FOUND` / `CONFLICT`, so a lost race still produces a sensible error rather than a 500.

### Validation

"Empty" means empty *after trimming*, so a title of `"   "` is rejected rather than stored as whitespace. `take` is bounded at both ends: `take: 0` would make a client paginating-until-empty loop forever, and an unbounded `take` lets one query pull the whole table.

On `updateDocument`, an omitted field and an explicit `null` are different things. Omitted means "leave it alone"; `null` on a non-nullable column is a client error. GraphQL's type system cannot express that distinction on an input object, so it is enforced in the service.

### N+1

`Document.collection` goes through a per-request `DataLoader`. Without it, selecting that field across a page of 20 documents costs 20 queries. It is built fresh for every request — a loader is a request-scoped batching buffer, not the caching layer this assignment excludes; sharing one across requests would serve stale rows.

### `totalCount`

Resolved lazily from a thunk on the connection, so the extra `COUNT` query only runs when a client actually selects the field.

### Indexes

Two composite indexes on `documents`, `(collection_id, created_at DESC, id DESC)` and `(is_archived, created_at DESC, id DESC)`, so the common filters and the sort are served together rather than leaving Postgres to sort after filtering.

### Tags as `text[]`

Tags are an unordered label set with no attributes of their own. A join table would add a table, a migration and a join for no gain at this size.

### Prisma 7

Prisma 7 no longer reads the connection URL from `schema.prisma`: the CLI takes it from [`prisma.config.ts`](prisma.config.ts) and the runtime connects through the `pg` driver adapter. It also dropped implicit `.env` loading, which is why the config file loads `dotenv` explicitly — that keeps `prisma migrate` working identically under Bun, plain Node and CI.

Injecting the connection string rather than importing it globally is also what lets the integration tests point a second client at the test database without touching global state.

### Exact dependency versions

Dependencies are pinned exactly rather than with `^`, alongside the lockfile. For a service, a reproducible install is worth more than picking up patch releases silently.

---

## Testing

```bash
bun run test              # 86 unit tests, no database required
bun run test:integration  # 21 integration tests against the Dockerized Postgres
bun run sanity            # lint + typecheck + both suites
```

**Unit tests** run resolvers against a recording Prisma stand-in, so they assert on the query Prisma *would* have received — the `where` clause, the `take + 1`, the `cursor` and `skip` — rather than only on the value that came back. They cover the validation edge cases: whitespace-only titles, `isArchived: false` and an empty `tags` array both being applied rather than skipped as falsy, an update with no fields, an explicit `null` for a non-nullable column, and an unrecognised database error being rethrown rather than mislabelled as a client error.

**Integration tests** execute real GraphQL operations through the Yoga `fetch` handler against real Postgres — the whole stack from SDL to database, so a mismatch between schema, resolvers and migrations fails a test rather than reaching a client. Migrations are applied with `migrate deploy` against `TEST_DATABASE_URL`, overridden for the child process only, so a test run can never touch the development database.

Docker Compose creates a separate `document_vault_test` database on first boot (`docker/init/`). That is a bootstrap script, not a schema migration — every table, column and index comes from `prisma migrate dev`.

---

## Known limitations

- **`search` is `ILIKE`-based.** It escapes `%`, `_` and `\` so they match literally (there are tests for this), but it is still a sequential substring scan. It will not stay fast on a large table — see below.
- **Deleting a collection cascades to its documents.** That is the schema's `onDelete: Cascade` and it is deliberate, but there is no `deleteCollection` mutation, so it is only reachable outside the API today.
- **`deleteDocument` returns `Boolean!`.** Returning the deleted document would let clients update their caches without a refetch; `Boolean!` was chosen for a smaller surface.
- **Resolver argument types are hand-written** (`src/schema/types.ts`) to mirror the SDL. At this size `graphql-codegen` is a build step and a dependency for very little — but the integration tests execute real operations against the real SDL, so drift shows up as a failing test rather than a silent `any`.

---

## How I would extend this

**Full-text search.** The current `ILIKE` scan is the first thing that breaks under load. I would add a generated `tsvector` column over `title` and `content` with a GIN index, and expose the current behaviour as a `search` argument and ranked full-text as a separate one, so callers opt into the semantics they want rather than having the meaning of `search` change under them.

**Authorisation, when it arrives.** The context factory is already the seam for it: an `authenticate` step would put the viewer on the context, and the services would take a viewer-scoped filter rather than each resolver remembering to add a `WHERE owner_id = ...`. Doing it in the service layer rather than in resolvers is what stops a new resolver from accidentally being unscoped.

**Bulk operations.** `moveDocuments(ids: [ID!]!, collectionId: ID!)` inside a transaction is the obvious next mutation — moving twenty documents one round trip at a time is the first thing a real client would complain about.

**Observability.** Structured request logging with an operation name and duration, plus Prisma query events, is what turns "the API feels slow" into a specific N+1 or a missing index. A tracing plugin on Yoga is the natural place.

**Soft deletes.** `isArchived` already covers "hide it"; if documents ever needed to be recoverable after deletion, `deletedAt` plus a Prisma client extension that filters it globally would be safer than relying on every query to remember.

**Pagination backwards.** The connection currently only walks forwards. `before`/`last` is a small change to the same query shape and would round out the type.

---

## Deliberately out of scope

Authentication, RBAC and permissions, GraphQL Federation, Redis or any caching layer, and deployment — all excluded by the brief.
