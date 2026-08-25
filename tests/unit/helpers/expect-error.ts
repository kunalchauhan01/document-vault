import { expect } from "bun:test";
import { GraphQLError } from "graphql";

/**
 * Runs `call` and returns the GraphQLError it raised.
 *
 * Validation throws synchronously while database mapping rejects a promise;
 * awaiting inside the try normalises both, so a test never has to know which kind
 * of failure it is asserting on. A call that succeeds fails the test loudly
 * instead of silently passing.
 */
export async function captureError(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to throw, but it succeeded.");
}

export async function captureGraphQLError(call: () => unknown): Promise<GraphQLError> {
  const error = await captureError(call);
  if (error instanceof GraphQLError) return error;
  throw error;
}

export async function expectGraphQLError(
  call: () => unknown,
  expected: { code: string; field?: string; messageIncludes?: string },
): Promise<GraphQLError> {
  const error = await captureGraphQLError(call);
  expect(error.extensions["code"]).toBe(expected.code);
  if (expected.field !== undefined) {
    expect(error.extensions["field"]).toBe(expected.field);
  }
  if (expected.messageIncludes !== undefined) {
    expect(error.message).toContain(expected.messageIncludes);
  }
  return error;
}
