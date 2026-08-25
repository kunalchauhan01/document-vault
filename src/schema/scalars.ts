import { GraphQLError, GraphQLScalarType, Kind } from "graphql";

function parseDateTime(value: unknown): Date {
  if (typeof value !== "string") {
    throw new GraphQLError("DateTime must be an ISO-8601 string.");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new GraphQLError(`DateTime is not a valid ISO-8601 string: "${value}".`);
  }
  return date;
}

/**
 * `DateTime` as a UTC ISO-8601 string.
 *
 * Prisma hands resolvers a `Date`, and GraphQL has no built-in date scalar, so
 * without this the field would either be serialised as a number or silently
 * stringified per host locale. Errors thrown here are GraphQL errors, which keeps
 * a malformed date argument a validation failure rather than a 500.
 */
export const DateTimeScalar = new GraphQLScalarType<Date, string>({
  name: "DateTime",
  description: "An ISO-8601 / RFC-3339 date-time string in UTC, e.g. \"2026-08-25T09:30:00.000Z\".",

  serialize(value: unknown): string {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value.toISOString();
    }
    if (typeof value === "string") {
      return parseDateTime(value).toISOString();
    }
    throw new GraphQLError("DateTime cannot represent a value that is not a Date.");
  },

  parseValue(value: unknown): Date {
    return parseDateTime(value);
  },

  parseLiteral(ast): Date {
    if (ast.kind !== Kind.STRING) {
      throw new GraphQLError("DateTime must be written as a string literal.");
    }
    return parseDateTime(ast.value);
  },
});
