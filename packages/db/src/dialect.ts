import { sql } from "drizzle-orm";

import type { AnyColumn, SQL } from "drizzle-orm";

// SQLite-specific SQL expressions. Kept in one file so a move to another
// database rewrites these, not every query that uses them.

/** `YYYY-MM` of an ISO `YYYY-MM-DD` date column. */
export function monthOf(column: AnyColumn): SQL<string> {
  return sql<string>`strftime('%Y-%m', ${column})`;
}

/** `YYYY` of an ISO `YYYY-MM-DD` date column. */
export function yearOf(column: AnyColumn): SQL<string> {
  return sql<string>`strftime('%Y', ${column})`;
}
