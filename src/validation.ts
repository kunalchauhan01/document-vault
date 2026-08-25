import { badUserInput } from "./errors.ts";

/**
 * Input rules, kept in one place so the same limits apply whether a value arrives
 * through `createDocument`, `updateDocument` or a query argument. GraphQL's type
 * system already rejects wrong *types*; everything here is about wrong *values*,
 * which it cannot express.
 */
export const LIMITS = {
  collectionName: 120,
  slug: 64,
  title: 200,
  content: 100_000,
  tagLength: 40,
  tagCount: 25,
  search: 200,
  take: { default: 20, min: 1, max: 100 },
} as const;

/** Lowercase alphanumeric words joined by single hyphens: `meeting-notes`, `q3`. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Canonical UUID (any version), matching the `@db.Uuid` columns. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Trims and rejects blank strings. "Empty" means empty *after* trimming, so a
 * title of `"   "` is rejected rather than silently stored as whitespace.
 */
export function assertNonEmpty(value: string, field: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw badUserInput(`${field} must not be empty.`, field);
  }
  if (trimmed.length > maxLength) {
    throw badUserInput(`${field} must be at most ${maxLength} characters.`, field);
  }
  return trimmed;
}

export function assertSlug(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw badUserInput("slug must not be empty.", "slug");
  }
  if (trimmed.length > LIMITS.slug) {
    throw badUserInput(`slug must be at most ${LIMITS.slug} characters.`, "slug");
  }
  if (!SLUG_PATTERN.test(trimmed)) {
    throw badUserInput(
      "slug must be lowercase alphanumeric words separated by single hyphens, e.g. \"meeting-notes\".",
      "slug",
    );
  }
  return trimmed;
}

/**
 * Guards every id before it reaches Postgres. Without this, a malformed id makes
 * Prisma raise a driver-level error that would surface as an unhelpful 500 rather
 * than a validation error the client can act on.
 */
export function assertUuid(value: string, field: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw badUserInput(`${field} must be a valid UUID.`, field);
  }
  return value;
}

/**
 * Normalises tags: trims, drops blanks, removes duplicates while preserving the
 * order the client sent, and enforces per-tag and per-document limits.
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.length > LIMITS.tagLength) {
      throw badUserInput(`Each tag must be at most ${LIMITS.tagLength} characters.`, "tags");
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  if (result.length > LIMITS.tagCount) {
    throw badUserInput(`A document may have at most ${LIMITS.tagCount} tags.`, "tags");
  }
  return result;
}

/**
 * Page size. Bounded on both ends: `take: 0` would loop forever for a client
 * paginating until an empty page, and an unbounded `take` lets one query pull the
 * whole table.
 */
export function assertTake(take: number | null | undefined): number {
  if (take === null || take === undefined) return LIMITS.take.default;
  if (!Number.isInteger(take)) {
    throw badUserInput("take must be an integer.", "take");
  }
  if (take < LIMITS.take.min || take > LIMITS.take.max) {
    throw badUserInput(
      `take must be between ${LIMITS.take.min} and ${LIMITS.take.max}.`,
      "take",
    );
  }
  return take;
}

/** A cursor is the id of the last row of the previous page. */
export function assertCursor(cursor: string | null | undefined): string | null {
  if (cursor === null || cursor === undefined) return null;
  return assertUuid(cursor, "cursor");
}

/**
 * A blank search is treated as "no search" rather than as a filter matching
 * everything, so `search: ""` and omitting the argument behave identically.
 */
export function normalizeSearch(search: string | null | undefined): string | null {
  if (search === null || search === undefined) return null;
  const trimmed = search.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > LIMITS.search) {
    throw badUserInput(`search must be at most ${LIMITS.search} characters.`, "search");
  }
  return trimmed;
}
