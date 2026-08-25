import type { GraphQLError } from "graphql";

import { badUserInput, conflict, notFound } from "../errors.ts";

/**
 * Translation of Prisma's error codes into GraphQL errors.
 *
 * There is a race between "check it exists" and "write it" that no amount of
 * pre-validation closes: a row can be deleted between the two statements. Rather
 * than pretend otherwise, writes let Postgres be the authority and map the
 * resulting error codes here, so a lost race still returns NOT_FOUND or CONFLICT
 * instead of an unhandled 500.
 *
 * Errors are matched on their `code` property rather than with `instanceof
 * Prisma.PrismaClientKnownRequestError`. Structural matching keeps this module
 * independent of the generated client (which is build output, not source) and
 * lets unit tests simulate a constraint violation without a database.
 */

/** Prisma error codes this service knows how to answer for. */
export const PrismaErrorCode = {
  /** Unique constraint violation. */
  UniqueViolation: "P2002",
  /** Foreign key constraint violation. */
  ForeignKeyViolation: "P2003",
  /** An operation depended on a row that does not exist. */
  RecordNotFound: "P2025",
} as const;

interface PrismaKnownError {
  code: string;
  meta?: Record<string, unknown>;
}

function asPrismaError(error: unknown): PrismaKnownError | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as { code?: unknown; meta?: unknown };
  if (typeof candidate.code !== "string") return null;
  const meta =
    typeof candidate.meta === "object" && candidate.meta !== null
      ? (candidate.meta as Record<string, unknown>)
      : undefined;
  return meta === undefined ? { code: candidate.code } : { code: candidate.code, meta };
}

export function isPrismaError(error: unknown, code: string): boolean {
  return asPrismaError(error)?.code === code;
}

/**
 * Returns a GraphQL error for the Prisma failures a client can actually cause, or
 * `null` for anything unrecognised -- which callers rethrow, so a genuine bug is
 * never disguised as a client error.
 */
export function translatePrismaError(error: unknown): GraphQLError | null {
  const prismaError = asPrismaError(error);
  if (prismaError === null) return null;

  switch (prismaError.code) {
    case PrismaErrorCode.UniqueViolation: {
      const field = uniqueTargetField(prismaError.meta);
      return conflict(
        field === null
          ? "A record with these values already exists."
          : `A collection with this ${field} already exists.`,
        field ?? undefined,
      );
    }
    case PrismaErrorCode.RecordNotFound: {
      const cause = prismaError.meta?.["cause"];
      return notFound("Record", typeof cause === "string" ? cause : "unknown");
    }
    case PrismaErrorCode.ForeignKeyViolation:
      return badUserInput("Referenced record does not exist.", "collectionId");
    default:
      return null;
  }
}

/**
 * Digs the offending column out of a P2002.
 *
 * Two shapes have to be handled: the classic `meta.target`, and the nested
 * `meta.driverAdapterError.cause.constraint.fields` that Prisma 7 produces when
 * running through a driver adapter (which is how this service connects). Falling
 * back to `null` keeps the error generic rather than wrong.
 */
function uniqueTargetField(meta: Record<string, unknown> | undefined): string | null {
  const target = meta?.["target"];
  if (typeof target === "string") return target;
  if (Array.isArray(target)) {
    const fromTarget = target.find((entry): entry is string => typeof entry === "string");
    if (fromTarget !== undefined) return fromTarget;
  }
  return firstConstraintField(meta?.["driverAdapterError"]);
}

function firstConstraintField(driverAdapterError: unknown): string | null {
  if (typeof driverAdapterError !== "object" || driverAdapterError === null) return null;
  const cause = (driverAdapterError as { cause?: unknown }).cause;
  if (typeof cause !== "object" || cause === null) return null;
  const constraint = (cause as { constraint?: unknown }).constraint;
  if (typeof constraint !== "object" || constraint === null) return null;
  const fields = (constraint as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return null;
  return fields.find((entry): entry is string => typeof entry === "string") ?? null;
}
