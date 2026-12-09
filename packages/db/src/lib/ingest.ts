import { eq } from "drizzle-orm";

import { readStatement } from "@pnl/statement";
import { accounts, transactions } from "@pnl/types";

import { rememberSignConvention } from "./accounts";
import { batchChunked, insertParamsPerRow } from "./batch";
import { saveColumnMapping } from "./column-mappings";
import { InvalidInputError, NotFoundError } from "./errors";

import type { RejectedRow, StatementRow, StatementTransaction } from "@pnl/statement";
import type { Account, ColumnMapping, TransactionType } from "@pnl/types";
import type { PnlDb } from "./client";

export type IngestUploadInput = {
  accountId: string;
  /** Kept on each Transaction as provenance. */
  fileName: string;
  /** The Statement's header row; its mapping is saved under these headers for the next upload of the same layout. */
  headers: string[];
  /** The Statement's data rows (header → cell text), in file order. */
  rows: StatementRow[];
  mapping: ColumnMapping;
  /**
   * What a positive amount means, as answered on the upload page. Used only for
   * a single-Amount Statement on an Account that has no Sign Convention yet.
   */
  signConvention?: TransactionType;
};

export type IngestUploadResult = {
  inserted: number;
  /** Rows read from the Statement whose natural key was already stored (ADR-0005). */
  duplicates: number;
  /** Rows that could not become a Transaction, with the reason. */
  rejected: RejectedRow[];
};

/**
 * One Statement upload: read its rows into Transactions on the server, insert
 * the ones whose natural key is new (ADR-0005), save the column mapping under
 * the headers, and remember the Account's Sign Convention if it had none.
 *
 * Throws NotFoundError for an unknown Account, and InvalidInputError for a
 * single-Amount Statement when neither the Account nor the upload has a Sign
 * Convention (Types are never invented).
 */
export async function ingestUpload(db: PnlDb, input: IngestUploadInput): Promise<IngestUploadResult> {
  assertMappingNamesHeaders(input.headers, input.mapping);
  const account = await loadAccount(db, input.accountId);
  const signConvention = resolveSignConvention(account, input);

  const { transactions: statementTransactions, rejected } = readStatement({
    rows: input.rows,
    mapping: input.mapping,
    signConvention,
    account
  });
  const inserted = await insertNew(db, statementTransactions, input.fileName);

  await saveColumnMapping(db, input.headers, input.mapping);
  if (signConvention && !account.positiveAmountType) {
    await rememberSignConvention(db, account.id, signConvention);
  }

  return { inserted, duplicates: statementTransactions.length - inserted, rejected };
}

/**
 * A mapping may only name columns of the Statement: a missing one would leave
 * every row blank, so all of them would be ignored without a report.
 */
function assertMappingNamesHeaders(headers: string[], mapping: ColumnMapping): void {
  const { kind: _kind, ...columns } = mapping;
  const missing = Object.values(columns).filter((column) => !headers.includes(column));
  if (missing.length > 0) {
    throw new InvalidInputError(`The column mapping names columns that aren't in the Statement: ${missing.join(", ")}`);
  }
}

async function loadAccount(db: PnlDb, accountId: string): Promise<Account> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
  if (!account) throw new NotFoundError(`Account ${accountId} not found`);
  return account;
}

/**
 * The Account's stored Sign Convention always wins; a different one sent is
 * ignored. Debit/Credit Statements never need one.
 */
function resolveSignConvention(account: Account, input: IngestUploadInput): TransactionType | undefined {
  if (input.mapping.kind === "debit-credit") return undefined;
  const resolved = account.positiveAmountType ?? input.signConvention;
  if (!resolved) {
    throw new InvalidInputError(
      `Account ${account.id} has no Sign Convention: say what a positive amount means to read a single-Amount Statement`
    );
  }
  return resolved;
}

/**
 * Insert with ON CONFLICT DO NOTHING on the natural key, within D1's
 * bound-parameter limits. Returns how many rows were actually inserted.
 */
async function insertNew(db: PnlDb, statementTransactions: StatementTransaction[], fileName: string): Promise<number> {
  if (statementTransactions.length === 0) return 0;
  const rows = statementTransactions.map(({ rawRow, ...tx }) => ({
    ...tx,
    id: crypto.randomUUID(),
    sourceFile: fileName,
    rawRow: JSON.stringify(rawRow)
  }));

  const results = (await batchChunked(db, rows, { paramsPerRow: insertParamsPerRow(transactions) }, (chunk) =>
    db
      .insert(transactions)
      .values(chunk)
      .onConflictDoNothing({
        target: [
          transactions.accountId,
          transactions.date,
          transactions.description,
          transactions.amountCents,
          transactions.occurrence
        ]
      })
      .returning({ id: transactions.id })
  )) as Array<Array<{ id: string }>>;
  return results.reduce((sum, insertedRows) => sum + insertedRows.length, 0);
}
