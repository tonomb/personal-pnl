import { describe, expect, it } from "vitest";

import { normalizeDate, readStatement } from "../index";

import type { ColumnMapping } from "@pnl/types";

const account = { id: "acc-1" };
const amountMapping: ColumnMapping = { kind: "amount", date: "Fecha", description: "Concepto", amount: "Importe" };

describe("readStatement", () => {
  it("turns a single-Amount row into a Transaction in cents", () => {
    const row = { Fecha: "2026-01-31", Concepto: "OXXO", Importe: "-45.50" };

    const { transactions, rejected } = readStatement({
      rows: [row],
      mapping: amountMapping,
      signConvention: "CREDIT",
      account
    });

    expect(rejected).toEqual([]);
    expect(transactions).toEqual([
      {
        accountId: "acc-1",
        date: "2026-01-31",
        description: "OXXO",
        amountCents: 4550,
        type: "DEBIT",
        occurrence: 1,
        rawRow: row
      }
    ]);
  });

  describe("dates", () => {
    it.each([
      ["2026-01-31", "2026-01-31"], // ISO
      ["31 Jan 2026", "2026-01-31"], // Amex Mexico
      ["01 Feb 2026", "2026-02-01"],
      ["1 December 2025", "2025-12-01"],
      ["31/01/2026", "2026-01-31"], // DD/MM/YYYY
      ["05/03/2026", "2026-03-05"], // ambiguous → DD/MM
      ["01/31/2026", "2026-01-31"], // MM/DD/YYYY
      ["2026/01/31", "2026-01-31"],
      ["1/3/26", "2026-03-01"], // D/M/YY
      ["15/6/90", "1990-06-15"], // 2-digit year ≥ 50 → 19xx
      ["  2026-01-31  ", "2026-01-31"]
    ])('reads "%s" as %s', (cell, expected) => {
      const { transactions } = readAmountRows([{ Fecha: cell, Concepto: "OXXO", Importe: "10" }]);
      expect(transactions.map((t) => t.date)).toEqual([expected]);
    });

    it("exposes the same date rule for the mapping preview", () => {
      expect(normalizeDate("31/01/2026")).toBe("2026-01-31");
      expect(normalizeDate("13/13/2026")).toBeNull();
      expect(normalizeDate("")).toBeNull();
    });
  });

  describe("amounts", () => {
    it.each([
      { cell: "1234.56", cents: 123456, type: "CREDIT" },
      { cell: "$1,234.56", cents: 123456, type: "CREDIT" },
      { cell: "(45.00)", cents: 4500, type: "DEBIT" },
      { cell: "($45.00)", cents: 4500, type: "DEBIT" },
      { cell: "-45.00", cents: 4500, type: "DEBIT" },
      { cell: "-$45.00", cents: 4500, type: "DEBIT" },
      { cell: "$-45.00", cents: 4500, type: "DEBIT" },
      { cell: " 1 234.5 ", cents: 123450, type: "CREDIT" },
      { cell: "+12", cents: 1200, type: "CREDIT" },
      { cell: ".5", cents: 50, type: "CREDIT" },
      { cell: "0.1", cents: 10, type: "CREDIT" }, // exact cents, no float drift
      { cell: "1,234,567.89", cents: 123456789, type: "CREDIT" },
      { cell: "999,999", cents: 99999900, type: "CREDIT" },
      { cell: "12.", cents: 1200, type: "CREDIT" }
    ])("reads $cell as $cents cents ($type)", ({ cell, cents, type }) => {
      const { transactions } = readAmountRows([{ Fecha: "2026-01-31", Concepto: "OXXO", Importe: cell }]);
      expect(transactions.map((t) => [t.amountCents, t.type])).toEqual([[cents, type]]);
    });
  });

  describe("Sign Convention", () => {
    it.each([
      { signConvention: "CREDIT", positive: "CREDIT", negative: "DEBIT" }, // checking export
      { signConvention: "DEBIT", positive: "DEBIT", negative: "CREDIT" } // credit-card export
    ] as const)("positive amounts are $positive under $signConvention", ({ signConvention, positive, negative }) => {
      const { transactions } = readAmountRows(
        [
          { Fecha: "2026-01-31", Concepto: "Nómina", Importe: "100.00" },
          { Fecha: "2026-01-31", Concepto: "OXXO", Importe: "(100.00)" }
        ],
        signConvention
      );
      expect(transactions.map((t) => t.type)).toEqual([positive, negative]);
    });

    it("refuses a single-Amount Statement without a Sign Convention, rather than inventing Types", () => {
      expect(() =>
        readStatement({
          rows: [{ Fecha: "2026-01-31", Concepto: "OXXO", Importe: "10" }],
          mapping: amountMapping,
          account
        })
      ).toThrow(/Sign Convention/);
    });
  });

  describe("rejected rows", () => {
    const good = { Fecha: "2026-01-31", Concepto: "OXXO", Importe: "-10" };

    it.each([
      { why: "unreadable date", cells: { Fecha: "13/13/2026" }, reason: "invalid-date" },
      { why: "empty date", cells: { Fecha: " " }, reason: "invalid-date" },
      { why: "empty description", cells: { Concepto: "  " }, reason: "missing-description" },
      { why: "blank amount", cells: { Importe: "" }, reason: "invalid-amount" },
      { why: "unreadable amount", cells: { Importe: "abc" }, reason: "invalid-amount" },
      { why: "amount with stray text", cells: { Importe: "12.50 MXN" }, reason: "invalid-amount" },
      { why: "two decimal points", cells: { Importe: "1.2.3" }, reason: "invalid-amount" },
      { why: "zero amount", cells: { Importe: "$0.00" }, reason: "invalid-amount" },
      { why: "amount rounding to zero cents", cells: { Importe: "0.001" }, reason: "invalid-amount" },
      // Unreadable in the supported format: rejected rather than misread.
      { why: "European amount", cells: { Importe: "1.234,56" }, reason: "invalid-amount" },
      { why: "comma after the decimal point", cells: { Importe: "1.234,5" }, reason: "invalid-amount" },
      { why: "more than 2 decimal places", cells: { Importe: "12.345" }, reason: "invalid-amount" },
      { why: "3 decimals after thousands", cells: { Importe: "1,234.567" }, reason: "invalid-amount" },
      { why: "decimal comma", cells: { Importe: "12,34" }, reason: "invalid-amount" },
      { why: "misplaced thousands separator", cells: { Importe: "1,23,456.00" }, reason: "invalid-amount" },
      { why: "leading comma", cells: { Importe: ",123" }, reason: "invalid-amount" },
      { why: "trailing comma", cells: { Importe: "1,234," }, reason: "invalid-amount" },
      { why: "doubled comma", cells: { Importe: "1,,234" }, reason: "invalid-amount" },
      { why: "comma in the fraction", cells: { Importe: ".5,0" }, reason: "invalid-amount" }
    ])("rejects a single-Amount row with $why as $reason", ({ cells, reason }) => {
      const { transactions, rejected } = readAmountRows([good, { ...good, ...cells }]);
      expect(transactions).toHaveLength(1);
      expect(rejected).toEqual([{ row: 2, reason }]);
    });

    it.each([
      { why: "neither Debit nor Credit", Cargo: "", Abono: " ", reason: "invalid-amount" },
      { why: "an unreadable Debit", Cargo: "n/a", Abono: "", reason: "invalid-amount" },
      { why: "a zero Credit", Cargo: "", Abono: "0", reason: "invalid-amount" },
      { why: "zero in both columns", Cargo: "0.00", Abono: "$0.00", reason: "invalid-amount" },
      { why: "a European Debit", Cargo: "1.234,56", Abono: "", reason: "invalid-amount" },
      { why: "both Debit and Credit", Cargo: "10", Abono: "10", reason: "ambiguous-amount" }
    ])("rejects a Debit/Credit row with $why as $reason", ({ Cargo, Abono, reason }) => {
      const { transactions, rejected } = readDebitCreditRows([{ Fecha: "2026-01-31", Concepto: "OXXO", Cargo, Abono }]);
      expect(transactions).toEqual([]);
      expect(rejected).toEqual([{ row: 1, reason }]);
    });

    it("reports the first failing field when several are bad: date, then description, then amount", () => {
      const { rejected } = readAmountRows([
        { Fecha: "x", Concepto: "", Importe: "abc" },
        { Fecha: "2026-01-31", Concepto: "", Importe: "abc" }
      ]);
      expect(rejected).toEqual([
        { row: 1, reason: "invalid-date" },
        { row: 2, reason: "missing-description" }
      ]);
    });

    it("never turns a blank or unreadable amount into 0 or NaN", () => {
      const { transactions } = readAmountRows([
        { ...good, Importe: "" },
        { ...good, Importe: "-" },
        { ...good, Importe: "()" },
        { ...good, Importe: "NaN" }
      ]);
      expect(transactions).toEqual([]);
    });

    it("does not let bad rows block the rest of the Statement", () => {
      const { transactions, rejected } = readAmountRows([
        { Fecha: "Saldo inicial", Concepto: "", Importe: "5,000.00" },
        good,
        { Fecha: "", Concepto: "Subtotal", Importe: "-10" },
        { ...good, Concepto: "7-Eleven" }
      ]);
      expect(transactions.map((t) => t.description)).toEqual(["OXXO", "7-Eleven"]);
      expect(rejected.map((r) => r.row)).toEqual([1, 3]);
    });

    it("ignores rows whose mapped cells are all empty, without reporting them, and keeps row numbers", () => {
      const { transactions, rejected } = readAmountRows([
        good,
        { Fecha: "", Concepto: " ", Importe: "", Notas: "footer text in an unmapped column" },
        {},
        { ...good, Fecha: "bad" }
      ]);
      expect(transactions).toHaveLength(1);
      expect(rejected).toEqual([{ row: 4, reason: "invalid-date" }]);
    });

    it("reports a row with only the amount filled, even when its header is literally 'amount'", () => {
      const mapping: ColumnMapping = { kind: "amount", date: "date", description: "description", amount: "amount" };
      const { rejected } = readStatement({
        rows: [{ date: "", description: "", amount: "5,000.00" }],
        mapping,
        signConvention: "CREDIT",
        account
      });
      expect(rejected).toEqual([{ row: 1, reason: "invalid-date" }]);
    });

    it("ignores blank Debit/Credit rows too", () => {
      const { transactions, rejected } = readDebitCreditRows([{ Fecha: "", Concepto: "", Cargo: "", Abono: "" }]);
      expect(transactions).toEqual([]);
      expect(rejected).toEqual([]);
    });
  });

  describe("occurrence", () => {
    it("numbers identical rows (date, description, cents) by their position in the Statement", () => {
      const toll = { Fecha: "2026-01-30", Concepto: "PASE SANTA FE VIAPASS", Importe: "-11.00" };
      const { transactions } = readAmountRows([
        toll,
        { Fecha: "2026-01-30", Concepto: "OXXO", Importe: "-11.00" }, // different description
        { ...toll, Importe: "-$11" }, // same cents written differently
        { ...toll, Fecha: "2026-01-31" }, // different date
        { ...toll, Importe: "-11.01" }, // different cents
        toll
      ]);
      expect(transactions.map((t) => [t.date, t.description, t.amountCents, t.occurrence])).toEqual([
        ["2026-01-30", "PASE SANTA FE VIAPASS", 1100, 1],
        ["2026-01-30", "OXXO", 1100, 1],
        ["2026-01-30", "PASE SANTA FE VIAPASS", 1100, 2],
        ["2026-01-31", "PASE SANTA FE VIAPASS", 1100, 1],
        ["2026-01-30", "PASE SANTA FE VIAPASS", 1101, 1],
        ["2026-01-30", "PASE SANTA FE VIAPASS", 1100, 3]
      ]);
    });

    it("does not count rejected rows", () => {
      const toll = { Fecha: "2026-01-30", Concepto: "PASE SANTA FE VIAPASS", Importe: "-11.00" };
      const { transactions } = readAmountRows([{ ...toll, Fecha: "not a date" }, toll]);
      expect(transactions.map((t) => t.occurrence)).toEqual([1]);
    });
  });

  describe("Debit/Credit mode", () => {
    it("reads the Debit column as DEBIT and the Credit column as CREDIT, as magnitudes", () => {
      const { transactions, rejected } = readDebitCreditRows([
        { Fecha: "2026-01-31", Concepto: "OXXO", Cargo: "$1,045.50", Abono: "" },
        { Fecha: "2026-01-31", Concepto: "Nómina", Cargo: " ", Abono: "20000" },
        { Fecha: "2026-01-31", Concepto: "Reembolso", Cargo: "", Abono: "(12.00)" }
      ]);
      expect(rejected).toEqual([]);
      expect(transactions.map((t) => [t.description, t.amountCents, t.type])).toEqual([
        ["OXXO", 104550, "DEBIT"],
        ["Nómina", 2000000, "CREDIT"],
        ["Reembolso", 1200, "CREDIT"]
      ]);
    });

    it("treats a zero in the unused column as empty", () => {
      const { transactions, rejected } = readDebitCreditRows([
        { Fecha: "2026-01-31", Concepto: "OXXO", Cargo: "45.00", Abono: "0.00" },
        { Fecha: "2026-01-31", Concepto: "Nómina", Cargo: "0", Abono: "$20,000.00" },
        { Fecha: "2026-01-31", Concepto: "Reembolso", Cargo: "$0.00", Abono: "(12.00)" }
      ]);
      expect(rejected).toEqual([]);
      expect(transactions.map((t) => [t.description, t.amountCents, t.type])).toEqual([
        ["OXXO", 4500, "DEBIT"],
        ["Nómina", 2000000, "CREDIT"],
        ["Reembolso", 1200, "CREDIT"]
      ]);
    });

    it("still rejects an unreadable cell next to an amount as ambiguous", () => {
      const { rejected } = readDebitCreditRows([
        { Fecha: "2026-01-31", Concepto: "OXXO", Cargo: "45.00", Abono: "n/a" }
      ]);
      expect(rejected).toEqual([{ row: 1, reason: "ambiguous-amount" }]);
    });

    it("never needs a Sign Convention, and ignores one if given", () => {
      const rows = [{ Fecha: "2026-01-31", Concepto: "OXXO", Cargo: "10", Abono: "" }];
      expect(readDebitCreditRows(rows).transactions.map((t) => t.type)).toEqual(["DEBIT"]);
      expect(readDebitCreditRows(rows, "CREDIT").transactions.map((t) => t.type)).toEqual(["DEBIT"]);
    });
  });
});

const debitCreditMapping: ColumnMapping = {
  kind: "debit-credit",
  date: "Fecha",
  description: "Concepto",
  debit: "Cargo",
  credit: "Abono"
};

function readDebitCreditRows(rows: Array<Record<string, string>>, signConvention?: "DEBIT" | "CREDIT") {
  return readStatement({ rows, mapping: debitCreditMapping, signConvention, account });
}

function readAmountRows(rows: Array<Record<string, string>>, signConvention: "DEBIT" | "CREDIT" = "CREDIT") {
  return readStatement({ rows, mapping: amountMapping, signConvention, account });
}
