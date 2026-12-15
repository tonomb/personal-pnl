import { parseAmountCents } from "./amounts";
import { normalizeDate } from "./dates";

import type { Account, ColumnMapping, TransactionType } from "@pnl/types";

/** One data row of a Statement: header → cell text. */
export type StatementRow = Record<string, string>;

export interface ReadStatementInput {
  /** The Statement's data rows, in file order, without the header row. */
  rows: StatementRow[];
  mapping: ColumnMapping;
  /**
   * The resolved Sign Convention: the Type a positive amount gets. Required when
   * `mapping.kind` is `"amount"`; ignored for Debit/Credit Statements.
   */
  signConvention?: TransactionType;
  account: Pick<Account, "id">;
}

/** A Transaction read from a Statement, before storage gives it an id. */
export interface StatementTransaction {
  accountId: string;
  /** YYYY-MM-DD */
  date: string;
  description: string;
  /** Positive integer minor units (ADR-0001). */
  amountCents: number;
  /** Bank-reported Type, provenance only (ADR-0002). */
  type: TransactionType;
  /** 1-based position among identical rows (date, description, cents) of this Statement (ADR-0005). */
  occurrence: number;
  /** The original row, kept as provenance. */
  rawRow: StatementRow;
}

/**
 * Why a row could not become a Transaction:
 * - `invalid-date`: the date is empty or unreadable
 * - `missing-description`: the description is empty
 * - `invalid-amount`: the amount is blank, unreadable or zero, or both Debit and Credit are empty
 *   (in Debit/Credit mode a zero cell counts as empty)
 * - `ambiguous-amount`: both Debit and Credit are filled (non-blank and non-zero)
 */
export type RejectionReason = "invalid-date" | "missing-description" | "invalid-amount" | "ambiguous-amount";

export interface RejectedRow {
  /** 1-based position in `rows`: the first data row after the header is row 1. */
  row: number;
  reason: RejectionReason;
}

export interface ReadStatementResult {
  transactions: StatementTransaction[];
  rejected: RejectedRow[];
}

type AmountResult = { amountCents: number; type: TransactionType } | { reason: RejectionReason };

/**
 * Read a Statement's rows into Transactions plus rejected rows. Pure: no I/O.
 *
 * Each row is checked in order (date, description, amount) and rejected with
 * the first failing reason; bad rows never stop the rest. Rows whose mapped
 * cells are all empty (trailing lines, footers) are skipped without a report.
 *
 * Throws when a single-Amount Statement comes without a Sign Convention: the
 * caller must resolve one first, because Types are never invented.
 */
export function readStatement(input: ReadStatementInput): ReadStatementResult {
  const { rows, mapping, account } = input;
  const readAmount = amountReader(mapping, input.signConvention);
  const mappedColumns =
    mapping.kind === "amount"
      ? [mapping.date, mapping.description, mapping.amount]
      : [mapping.date, mapping.description, mapping.debit, mapping.credit];
  const transactions: StatementTransaction[] = [];
  const rejected: RejectedRow[] = [];
  const seen = new Map<string, number>();

  rows.forEach((row, index) => {
    const reject = (reason: RejectionReason) => rejected.push({ row: index + 1, reason });
    if (mappedColumns.every((column) => isBlank(row[column]))) return;

    const date = normalizeDate(row[mapping.date] ?? "");
    if (!date) return reject("invalid-date");

    const description = (row[mapping.description] ?? "").trim();
    if (!description) return reject("missing-description");

    const amount = readAmount(row);
    if ("reason" in amount) return reject(amount.reason);

    // Identical rows of one Statement are separate Transactions (ADR-0005).
    const key = JSON.stringify([date, description, amount.amountCents]);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);

    transactions.push({ accountId: account.id, date, description, ...amount, occurrence, rawRow: row });
  });

  return { transactions, rejected };
}

function amountReader(
  mapping: ColumnMapping,
  signConvention: TransactionType | undefined
): (row: StatementRow) => AmountResult {
  if (mapping.kind === "debit-credit") {
    return (row) => {
      const debit = row[mapping.debit];
      const credit = row[mapping.credit];
      const debitFilled = isFilledDebitCreditCell(debit);
      const creditFilled = isFilledDebitCreditCell(credit);
      if (debitFilled && creditFilled) return { reason: "ambiguous-amount" };
      if (debitFilled) return magnitude(debit, "DEBIT");
      if (creditFilled) return magnitude(credit, "CREDIT");
      return { reason: "invalid-amount" };
    };
  }

  if (!signConvention) {
    throw new Error("A single-Amount Statement needs a Sign Convention to decide each Transaction's Type");
  }
  const opposite: TransactionType = signConvention === "CREDIT" ? "DEBIT" : "CREDIT";
  return (row) => magnitude(row[mapping.amount], signConvention, opposite);
}

/**
 * A cell's amount as a positive magnitude with its Type: `type`, or
 * `typeIfNegative` when the cell is negative.
 */
function magnitude(cell: string | undefined, type: TransactionType, typeIfNegative = type): AmountResult {
  const signed = parseAmountCents(cell ?? "");
  if (!signed) return { reason: "invalid-amount" }; // null (blank/unreadable) or zero
  return { amountCents: Math.abs(signed), type: signed < 0 ? typeIfNegative : type };
}

/**
 * Whether a Debit/Credit cell holds a value. A zero counts as empty, because many
 * banks write `0.00` in the unused column; an unreadable cell counts as filled.
 */
function isFilledDebitCreditCell(cell: string | undefined): boolean {
  return !isBlank(cell) && parseAmountCents(cell ?? "") !== 0;
}

function isBlank(cell: string | undefined): boolean {
  return (cell ?? "").trim() === "";
}
