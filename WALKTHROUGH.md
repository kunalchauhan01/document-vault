# Walkthrough

A written version of the walkthrough, covering how the project is put together and the decisions I actually had to stop and think about.

## The stack, and one surprise

Bun, TypeScript in strict mode, GraphQL Yoga schema-first, Postgres in Docker, Prisma on top.

I hadn't used Bun or Yoga before this, so some of my time went on docs rather than code. The thing that caught me out was Prisma 7. It no longer reads the connection URL from `schema.prisma`, and it dropped implicit `.env` loading. Both of those now live in `prisma.config.ts`, which is why that file exists and why it imports `dotenv` explicitly. The runtime connects through the `pg` driver adapter instead of a Rust engine. It took me a while to work out that this was a version change and not something I'd broken.

One small consequence I liked: because the connection string is passed into the client rather than read from a global, the integration tests can point a second client at a separate test database without any global state fiddling.

## How it's laid out

```
src/
  schema/      the SDL, a DateTime scalar, TS types mirroring the SDL
  resolvers/   thin, argument shape in, service call out
  services/    validation + persistence
  db/          Prisma client factory, Prisma error mapping
  validation.ts
  errors.ts
```

Resolvers are deliberately boring. All the real logic sits in the services. The reason isn't tidiness for its own sake: `Query.documents` and `Collection.documents` both go through the same `buildDocumentConnection` helper, so a filter can't quietly behave differently depending on which one you came in through. `Collection.documents` overrides `collectionId` with the parent's id, so you can't pass one in and get another collection's documents back.

## Pagination, and the bit I'd defend hardest

Cursor-based, not offset. With offsets, if a row is inserted while a client is paging, everything after it shifts and the client either sees a duplicate or misses a row entirely. Cursors don't have that problem.

The query fetches `take + 1` rows and throws the extra one away. That means `hasNextPage` is exact after a single query rather than needing a second "is there more?" round trip.

The part I actually spent time on is the ordering: `createdAt DESC, id DESC`. The `id` isn't decoration. `createdAt` only has millisecond precision, so two documents written in the same millisecond have no defined order between them, and a cursor pointing at one of them can skip or repeat the other. It's the kind of thing that works fine on your machine and then breaks on a bulk import.

There's an integration test that seeds five documents sharing one timestamp, pages through them three pages deep, and asserts every row is seen exactly once. That test can't be written against an in-memory array, which is part of why it's an integration test.

## A bug I found on the way

While writing tests for search I tried searching for `%` and got every row back.

Prisma compiles `contains` into an `ILIKE` with your term dropped straight into the pattern, so `%` and `_` were being treated as SQL wildcards. Searching `"100%"` matched far more than it should, and nothing errored, it just quietly returned wrong results.

Postgres uses backslash as the LIKE escape character by default, so escaping `\`, `%` and `_` fixes it. There's a unit test on the generated `where` clause and an integration test that proves a search for `%` now returns only the row containing one.

I'm mentioning this because I nearly didn't catch it. I only found it because I was writing search tests and picked a deliberately awkward input.

## Errors

Everything a client can cause comes back as a real `GraphQLError` with a code in `extensions` (`BAD_USER_INPUT`, `NOT_FOUND`, `CONFLICT`) and usually the offending field name, so clients can branch on the code rather than parsing message strings. Anything unrecognised is treated as our bug and gets masked by Yoga, so a stack trace or connection string can't leak out.

Two decisions inside that:

Ids are checked against a UUID pattern before they reach Postgres. Without that, a malformed id surfaces as a driver-level error the client can't do anything useful with.

Writes don't check existence first. Checking "does this exist?" and then writing is a race, since the row can be deleted in between. So the write goes ahead and Prisma's error codes (P2002, P2003, P2025) are mapped back to CONFLICT and NOT_FOUND. `moveDocument` is the one exception, because I wanted a missing target to say "collection not found" rather than name a foreign key constraint.

## Smaller calls

`isArchived: false` and `tags: []` are both applied rather than skipped as falsy, and there are unit tests for both, because that's exactly the sort of thing a truthiness check breaks.

On `updateDocument`, leaving a field out means "don't touch it", but passing an explicit `null` for `title` or `content` is an error. GraphQL's type system can't express that difference on an input object, so it's enforced in the service.

Tags are a Postgres `text[]`. They're an unordered set of labels with no attributes of their own, and a join table would have meant another table, another migration and a join for nothing.

`Document.collection` goes through a DataLoader. Without it, asking for that field across a page of 20 documents is 20 queries. It's built fresh per request. I want to be clear that this isn't the caching layer the brief ruled out, it holds nothing between requests and sharing one across requests would serve stale data.

I wrote the resolver argument types by hand instead of adding graphql-codegen. At two types and six operations, codegen felt like a build step and a dependency for very little. The integration tests run real operations against the real SDL, so if the types drift from the schema a test fails rather than an `any` slipping through.

## What I'd do next

The `ILIKE` search is the first thing that would fall over at scale. I'd add a generated `tsvector` column with a GIN index and expose ranked full-text as a separate argument rather than silently changing what `search` means.

After that: bulk `moveDocuments` in a transaction, request logging with operation name and duration, and backwards pagination, which is a small change to the same query shape.

If auth ever arrives, the context factory is the seam. I'd put the viewer on the context and push scoping into the services rather than into individual resolvers, so a new resolver can't accidentally be unscoped.

## Running it

```bash
docker compose up -d && bun install && bun run gendb && bun run dev
```

`bun run sanity` runs lint, typecheck, 86 unit tests and 21 integration tests in one go. I've run all of it, plus `docker build`, on a clean Windows machine.
