import { drizzle } from "drizzle-orm/d1";

import type { AnyD1Database } from "drizzle-orm/d1";

import * as schema from "@pnl/types";

export type PnlDb = ReturnType<typeof drizzle<typeof schema>>;

/**
 * The one place a database handle is built. Apps pass their D1 binding and
 * get back the handle every `@pnl/db` function takes; nothing outside this
 * package needs to know the handle is Drizzle-over-D1.
 */
export function openPnlDb(d1: AnyD1Database): PnlDb {
  return drizzle(d1, { schema });
}
