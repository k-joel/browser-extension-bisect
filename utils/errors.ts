/**
 * The one way this codebase renders an unknown rejection for a human. `catch` binds
 * `unknown`, and `String(error)` on a plain object yields "[object Object]", so the
 * message has to be taken from the error when there is one.
 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
