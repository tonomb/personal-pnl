import { eq } from "drizzle-orm";

import { columnMappings } from "@pnl/types";

import type { ColumnMapping } from "@pnl/types";
import type { PnlDb } from "./client";

type StoredColumnMapping = typeof columnMappings.$inferSelect;

/**
 * A Statement layout's identity: its headers, order-independent. The hash is
 * the one the browser used before LAG-136, so mappings saved then still match.
 */
function fingerprint(headers: string[]): string {
  const s = [...headers].sort().join(",");
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

/** The kind is read from which nullable columns are stored, never guessed from the UI. */
function fromStorage(row: StoredColumnMapping): ColumnMapping | null {
  if (row.debitCol && row.creditCol) {
    return {
      kind: "debit-credit",
      date: row.dateCol,
      description: row.descriptionCol,
      debit: row.debitCol,
      credit: row.creditCol
    };
  }
  if (row.amountCol) {
    return { kind: "amount", date: row.dateCol, description: row.descriptionCol, amount: row.amountCol };
  }
  return null;
}

function toStorage(mapping: ColumnMapping) {
  return {
    dateCol: mapping.date,
    descriptionCol: mapping.description,
    amountCol: mapping.kind === "amount" ? mapping.amount : null,
    debitCol: mapping.kind === "debit-credit" ? mapping.debit : null,
    creditCol: mapping.kind === "debit-credit" ? mapping.credit : null
  };
}

/** Saves the mapping for this header layout, replacing any earlier one. */
export async function saveColumnMapping(db: PnlDb, headers: string[], mapping: ColumnMapping): Promise<void> {
  const columns = toStorage(mapping);
  await db
    .insert(columnMappings)
    .values({ fileFingerprint: fingerprint(headers), ...columns })
    .onConflictDoUpdate({ target: columnMappings.fileFingerprint, set: columns });
}

/** The saved column mapping for this header layout, or null if the layout is new. */
export async function getColumnMapping(db: PnlDb, headers: string[]): Promise<ColumnMapping | null> {
  const [row] = await db
    .select()
    .from(columnMappings)
    .where(eq(columnMappings.fileFingerprint, fingerprint(headers)))
    .limit(1);
  return row ? fromStorage(row) : null;
}
