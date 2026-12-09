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
