/**
 * Typed failures `@pnl/db` throws. Callers map error *types* to their own
 * transport (tRPC codes, MCP tool errors) and never parse driver messages.
 */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/** The input passed schema validation but no row could ever satisfy it. */
export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInputError";
  }
}

/**
 * True when a write failed on a UNIQUE constraint over `table.column`. Internal:
 * the only place that knows how the driver phrases it (D1 wraps the SQLite
 * error as `cause`).
 */
export function isUniqueViolation(err: unknown, table: string, column: string): boolean {
  const messages = [err, err instanceof Error ? err.cause : undefined]
    .filter((e): e is Error => e instanceof Error)
    .map((e) => e.message);
  return messages.some((m) => m.includes("UNIQUE constraint failed") && m.includes(`${table}.${column}`));
}
