import { describe, expect, test } from "bun:test";

import { ErrorCode } from "../../src/errors.ts";
import {
  assertCursor,
  assertNonEmpty,
  assertSlug,
  assertTake,
  assertUuid,
  LIMITS,
  normalizeSearch,
  normalizeTags,
} from "../../src/validation.ts";
import { expectGraphQLError } from "./helpers/expect-error.ts";
import { testUuid } from "./helpers/fake-prisma.ts";

describe("assertNonEmpty", () => {
  test("trims surrounding whitespace", () => {
    expect(assertNonEmpty("  Standup notes  ", "title", LIMITS.title)).toBe("Standup notes");
  });

  test.each([["", "empty string"], ["   ", "whitespace only"], ["\n\t", "newlines and tabs"]])(
    "rejects %p (%s)",
    async (value) => {
      await expectGraphQLError(() => assertNonEmpty(value, "title", LIMITS.title), {
        code: ErrorCode.BadUserInput,
        field: "title",
        messageIncludes: "must not be empty",
      });
    },
  );

  test("rejects values over the limit but accepts the limit itself", async () => {
    expect(assertNonEmpty("a".repeat(LIMITS.title), "title", LIMITS.title)).toHaveLength(
      LIMITS.title,
    );
    await expectGraphQLError(
      () => assertNonEmpty("a".repeat(LIMITS.title + 1), "title", LIMITS.title),
      { code: ErrorCode.BadUserInput, field: "title" },
    );
  });

  test("measures length after trimming, so padding does not push a valid value over", () => {
    const padded = `  ${"a".repeat(LIMITS.title)}  `;
    expect(assertNonEmpty(padded, "title", LIMITS.title)).toHaveLength(LIMITS.title);
  });
});

describe("assertSlug", () => {
  test.each(["notes", "meeting-notes", "q3-2026-review", "a1"])("accepts %p", (slug) => {
    expect(assertSlug(slug)).toBe(slug);
  });

  test.each([
    ["Meeting-Notes", "uppercase"],
    ["meeting notes", "spaces"],
    ["-notes", "leading hyphen"],
    ["notes-", "trailing hyphen"],
    ["meeting--notes", "doubled hyphen"],
    ["notes_2026", "underscore"],
    ["notes/2026", "slash"],
    ["", "empty"],
  ])("rejects %p (%s)", async (slug) => {
    await expectGraphQLError(() => assertSlug(slug), {
      code: ErrorCode.BadUserInput,
      field: "slug",
    });
  });
});

describe("assertUuid", () => {
  test("accepts a canonical uuid", () => {
    const id = testUuid(7);
    expect(assertUuid(id, "id")).toBe(id);
  });

  test.each(["not-a-uuid", "", "1234", `${testUuid(1)}extra`])("rejects %p", async (value) => {
    await expectGraphQLError(() => assertUuid(value, "id"), {
      code: ErrorCode.BadUserInput,
      field: "id",
      messageIncludes: "valid UUID",
    });
  });
});

describe("normalizeTags", () => {
  test("trims, drops blanks and de-duplicates while preserving order", () => {
    expect(normalizeTags([" team ", "team", "", "   ", "planning"])).toEqual(["team", "planning"]);
  });

  test("an empty list is valid and means 'no tags'", () => {
    expect(normalizeTags([])).toEqual([]);
  });

  test("rejects an over-long tag", async () => {
    await expectGraphQLError(() => normalizeTags(["a".repeat(LIMITS.tagLength + 1)]), {
      code: ErrorCode.BadUserInput,
      field: "tags",
    });
  });

  test("counts tags after de-duplication", () => {
    const duplicated = Array.from({ length: LIMITS.tagCount + 5 }, () => "same");
    expect(normalizeTags(duplicated)).toEqual(["same"]);
  });

  test("rejects too many distinct tags", async () => {
    const tags = Array.from({ length: LIMITS.tagCount + 1 }, (_value, index) => `tag-${index}`);
    await expectGraphQLError(() => normalizeTags(tags), {
      code: ErrorCode.BadUserInput,
      field: "tags",
    });
  });
});

describe("assertTake", () => {
  test("defaults when absent", () => {
    expect(assertTake(undefined)).toBe(LIMITS.take.default);
    expect(assertTake(null)).toBe(LIMITS.take.default);
  });

  test("accepts the boundaries", () => {
    expect(assertTake(LIMITS.take.min)).toBe(LIMITS.take.min);
    expect(assertTake(LIMITS.take.max)).toBe(LIMITS.take.max);
  });

  test.each([0, -1, LIMITS.take.max + 1])("rejects %p", async (take) => {
    await expectGraphQLError(() => assertTake(take), {
      code: ErrorCode.BadUserInput,
      field: "take",
    });
  });

  test("rejects a non-integer", async () => {
    await expectGraphQLError(() => assertTake(2.5), {
      code: ErrorCode.BadUserInput,
      field: "take",
    });
  });
});

describe("assertCursor", () => {
  test("absent means 'first page'", () => {
    expect(assertCursor(undefined)).toBeNull();
    expect(assertCursor(null)).toBeNull();
  });

  test("rejects a malformed cursor rather than passing it to the database", async () => {
    await expectGraphQLError(() => assertCursor("page-2"), {
      code: ErrorCode.BadUserInput,
      field: "cursor",
    });
  });
});

describe("normalizeSearch", () => {
  test("a blank search means 'no search', not 'match everything'", () => {
    expect(normalizeSearch(undefined)).toBeNull();
    expect(normalizeSearch(null)).toBeNull();
    expect(normalizeSearch("")).toBeNull();
    expect(normalizeSearch("    ")).toBeNull();
  });

  test("trims the term", () => {
    expect(normalizeSearch("  graphql  ")).toBe("graphql");
  });

  test("rejects an over-long term", async () => {
    await expectGraphQLError(() => normalizeSearch("a".repeat(LIMITS.search + 1)), {
      code: ErrorCode.BadUserInput,
      field: "search",
    });
  });
});
