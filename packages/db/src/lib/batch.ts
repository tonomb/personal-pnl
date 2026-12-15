import { getTableColumns } from "drizzle-orm";

import type { Table } from "drizzle-orm";
import type { PnlDb } from "./client";

// D1 allows at most 100 bound parameters per statement and 100 statements per
// db.batch() round-trip. Budget below the param limit to leave headroom.
const PARAMS_PER_STATEMENT = 90;
const STATEMENTS_PER_BATCH = 100;

type BatchStatement = Parameters<PnlDb["batch"]>[0][number];

export type ParamBudget = {
  /** Bound params each row adds to the statement (1 for an id in `IN (…)`, the column count for an insert). */
  paramsPerRow: number;
  /** Bound params the statement has regardless of row count, e.g. a `SET` value or an extra `WHERE` term. */
  fixedParams?: number;
};

/** Params per row when inserting full rows into `table`: an upper bound, one per column. */
export function insertParamsPerRow(table: Table): number {
  return Object.keys(getTableColumns(table)).length;
}

function chunks<T>(arr: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}

/**
 * Run one statement per chunk of `rows`, sized so no statement exceeds D1's
 * bound-parameter limit, grouped into as few db.batch() round-trips as allowed.
 * The ONLY place those limits are encoded. Results come back per statement.
 */
export async function batchChunked<T>(
  db: PnlDb,
  rows: T[],
  budget: ParamBudget,
  toStatement: (rows: T[]) => BatchStatement
): Promise<unknown[]> {
  const rowsPerStatement = Math.floor((PARAMS_PER_STATEMENT - (budget.fixedParams ?? 0)) / budget.paramsPerRow);
  if (rowsPerStatement < 1) {
    throw new Error(`A single row needs more than ${PARAMS_PER_STATEMENT} bound params`);
  }
  const statements = chunks(rows, rowsPerStatement).map(toStatement);
  const results: unknown[] = [];
  for (const group of chunks(statements, STATEMENTS_PER_BATCH)) {
    const groupResults = (await db.batch(group as [BatchStatement, ...BatchStatement[]])) as unknown[];
    results.push(...groupResults);
  }
  return results;
}
