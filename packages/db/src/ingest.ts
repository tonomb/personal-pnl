import { eq, inArray } from "drizzle-orm";

import { toCents } from "@pnl/money";
import { columnMappings, transactions } from "@pnl/types";

import { rememberSignConvention } from "./accounts";
import { batchChunked, insertParamsPerRow } from "./batch";

import type { ColumnMapping, ColumnMappingInput, TransactionType, TransactionUpload } from "@pnl/types";
import type { PnlDb } from "./client";

export type InsertTransactionsResult = {
  inserted: number;
  duplicates: number;
};

/**
 * Ingestion: dedupe by id, convert major-unit amounts to integer cents
 * (ADR-0001 — the only place upload precision is decided), and insert within
 * D1's bound-parameter limits.
 */
export async function insertTransactions(
  db: PnlDb,
  txs: TransactionUpload[],
  accountId: string
): Promise<InsertTransactionsResult> {
  if (txs.length === 0) return { inserted: 0, duplicates: 0 };

  const submittedIds = txs.map((tx) => tx.id);
  const dedupeResults = (await batchChunked(db, submittedIds, { paramsPerRow: 1 }, (chunk) =>
    db.select({ id: transactions.id }).from(transactions).where(inArray(transactions.id, chunk))
  )) as Array<Array<{ id: string }>>;
  const existingIds = new Set<string>();
  for (const rows of dedupeResults) {
    for (const row of rows) existingIds.add(row.id);
  }

  const newRows = txs
    .filter((tx) => !existingIds.has(tx.id))
    .map(({ amount, ...tx }) => ({ ...tx, amountCents: toCents(amount), accountId }));

  await batchChunked(db, newRows, { paramsPerRow: insertParamsPerRow(transactions) }, (rows) =>
    db.insert(transactions).values(rows)
  );

  return { inserted: newRows.length, duplicates: existingIds.size };
}

export type IngestUploadInput = {
  transactions: TransactionUpload[];
  accountId: string;
  /** The CSV column mapping, saved under its file fingerprint for the next upload of the same layout. */
  mapping: ColumnMappingInput;
  /** How this bank signs single-Amount-column rows; remembered on the Account only if it has none yet. */
  positiveAmountType?: TransactionType;
};

/** One CSV upload: save its column mapping, learn the Account's sign convention, insert new Transactions. */
export async function ingestUpload(db: PnlDb, input: IngestUploadInput): Promise<InsertTransactionsResult> {
  const { mapping } = input;
  await db
    .insert(columnMappings)
    .values(mapping)
    .onConflictDoUpdate({
      target: columnMappings.fileFingerprint,
      set: {
        dateCol: mapping.dateCol,
        descriptionCol: mapping.descriptionCol,
        amountCol: mapping.amountCol,
        debitCol: mapping.debitCol,
        creditCol: mapping.creditCol
      }
    });
  if (input.positiveAmountType) {
    await rememberSignConvention(db, input.accountId, input.positiveAmountType);
  }
  return insertTransactions(db, input.transactions, input.accountId);
}

/** The saved column mapping for a CSV layout, or null if this layout is new. */
export async function getColumnMapping(db: PnlDb, fingerprint: string): Promise<ColumnMapping | null> {
  const [mapping] = await db
    .select()
    .from(columnMappings)
    .where(eq(columnMappings.fileFingerprint, fingerprint))
    .limit(1);
  return mapping ?? null;
}
