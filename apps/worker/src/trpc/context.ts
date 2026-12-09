import { openPnlDb } from "@pnl/db";

import type { Env } from "../context";
import type { TRPCContext } from "./trpc-context";

export type { TRPCContext } from "./trpc-context";

export function createContext(env: Env): TRPCContext {
  return { db: openPnlDb(env.DB) };
}
