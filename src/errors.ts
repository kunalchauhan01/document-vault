import { GraphQLError } from "graphql";

/**
 * Error codes surfaced to clients in `extensions.code`.
 *
 * Every error a client can legitimately cause maps to one of these, so a client
 * can branch on the code instead of pattern-matching on message strings. Anything
 * that is *not* one of these is a bug on our side and is masked by GraphQL Yoga
 * as an opaque "Unexpected error" rather than leaking a stack trace.
 */
export const ErrorCode = {
  BadUserInput: "BAD_USER_INPUT",
  NotFound: "NOT_FOUND",
  Conflict: "CONFLICT",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Invalid input: empty title, malformed slug, out-of-range `take`, and so on. */
export function badUserInput(message: string, field?: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: field === undefined
      ? { code: ErrorCode.BadUserInput }
      : { code: ErrorCode.BadUserInput, field },
  });
}

/** The referenced row does not exist. */
export function notFound(entity: string, id: string): GraphQLError {
  return new GraphQLError(`${entity} with id "${id}" was not found.`, {
    extensions: { code: ErrorCode.NotFound, entity, id },
  });
}

/** The write conflicts with existing data, e.g. a duplicate collection slug. */
export function conflict(message: string, field?: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: field === undefined
      ? { code: ErrorCode.Conflict }
      : { code: ErrorCode.Conflict, field },
  });
}
