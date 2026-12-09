import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import {
  categorizeTransactions,
  createAccount,
  getColumnMapping,
  ingestUpload,
  InvalidInputError,
  listAccounts,
  NotFoundError,
  openPnlDb,
  updateAccount
} from "@pnl/db";
import { accounts, categories, columnMappings, transactions } from "@pnl/types";

import type { IngestUploadInput } from "@pnl/db";

function makeDb() {
  return openPnlDb(env.DB);
}

const headers = ["Date", "Description", "Amount"];
const aMapping = { kind: "amount" as const, date: "Date", description: "Description", amount: "Amount" };
const dcHeaders = ["Fecha", "Concepto", "Cargo", "Abono"];
const dcMapping = {
  kind: "debit-credit" as const,
  date: "Fecha",
  description: "Concepto",
  debit: "Cargo",
  credit: "Abono"
};

const fileName = "bank.csv";
const coffee = { Date: "2024-01-01", Description: "Coffee", Amount: "4.50" };
const salary = { Date: "2024-01-02", Description: "Salary", Amount: "-1000.00" };

let accountId: string;

/** One single-Amount Statement upload to the test Account; positive amounts are Debits unless overridden. */
function upload(rows: Array<Record<string, string>>, overrides: Partial<IngestUploadInput> = {}): IngestUploadInput {
  return { accountId, fileName, headers, rows, mapping: aMapping, signConvention: "DEBIT", ...overrides };
}

async function storedTransactions() {
  return makeDb().select().from(transactions).orderBy(transactions.date, transactions.occurrence);
}

async function storedSignConvention() {
  return (await listAccounts(makeDb())).find((a) => a.id === accountId)!.positiveAmountType;
}

beforeEach(async () => {
  const db = makeDb();
  await db.delete(transactions);
  await db.delete(columnMappings);
  await db.delete(categories);
  await db.delete(accounts);
  ({ id: accountId } = await createAccount(db, {
    name: "Test Bank",
    institution: "Test Bank",
    type: "CHECKING"
  }));
});

describe("getColumnMapping", () => {
  it("returns null for headers never uploaded", async () => {
    expect(await getColumnMapping(makeDb(), ["Fecha", "Concepto", "Importe"])).toBeNull();
  });

  it("finds a Debit/Credit mapping saved before fingerprints moved to the server, as debit-credit", async () => {
    const db = makeDb();
    // Stored by the old upload page, which fingerprinted these headers in the browser.
    await db.insert(columnMappings).values({
      fileFingerprint: "yb0omd",
      dateCol: "Fecha",
      descriptionCol: "Concepto",
      debitCol: "Cargo",
      creditCol: "Abono"
    });

    expect(await getColumnMapping(db, dcHeaders)).toEqual(dcMapping);
  });
});

describe("ingestUpload", () => {
  it("stores the Statement's rows as Transactions under the Account, in integer cents", async () => {
    const result = await ingestUpload(makeDb(), upload([coffee, salary]));

    expect(result).toEqual({ inserted: 2, duplicates: 0, rejected: [] });
    const stored = await storedTransactions();
    expect(stored.map((t) => [t.accountId, t.date, t.description, t.amountCents, t.type, t.sourceFile])).toEqual([
      [accountId, "2024-01-01", "Coffee", 450, "DEBIT", fileName],
      [accountId, "2024-01-02", "Salary", 100000, "CREDIT", fileName]
    ]);
    expect(JSON.parse(stored[0]!.rawRow!)).toEqual(coffee);
  });

  it("gives each Transaction an opaque UUID", async () => {
    await ingestUpload(makeDb(), upload([coffee, salary]));

    const ids = (await storedTransactions()).map((t) => t.id);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("stores the same charge on two Accounts twice", async () => {
    const { id: otherAccountId } = await createAccount(makeDb(), {
      name: "Credit Card",
      institution: "Test Bank",
      type: "CREDIT"
    });

    await ingestUpload(makeDb(), upload([coffee]));
    const result = await ingestUpload(makeDb(), upload([coffee], { accountId: otherAccountId }));

    expect(result).toEqual({ inserted: 1, duplicates: 0, rejected: [] });
    expect((await storedTransactions()).map((t) => t.accountId).sort()).toEqual([accountId, otherAccountId].sort());
  });

  it("counts the rows of an overlapping re-upload for the same Account as duplicates", async () => {
    await ingestUpload(makeDb(), upload([coffee]));

    const result = await ingestUpload(makeDb(), upload([coffee, salary]));

    expect(result).toEqual({ inserted: 1, duplicates: 1, rejected: [] });
    expect(await storedTransactions()).toHaveLength(2);
  });

  it("stores two identical rows of one Statement as two Transactions, and dedupes both on re-upload", async () => {
    const toll = { Date: "2026-01-30", Description: "PASE SANTA FE", Amount: "11.00" };

    expect(await ingestUpload(makeDb(), upload([toll, toll]))).toEqual({ inserted: 2, duplicates: 0, rejected: [] });
    expect(await ingestUpload(makeDb(), upload([toll, toll, toll]))).toEqual({
      inserted: 1,
      duplicates: 2,
      rejected: []
    });
    expect((await storedTransactions()).map((t) => t.occurrence)).toEqual([1, 2, 3]);
  });

  it("dedupes against a Transaction stored before identity became the natural key", async () => {
    // Imported by the old upload page: a browser-computed hash id, no occurrence sent.
    await makeDb().insert(transactions).values({
      id: "1x2y3z",
      date: "2024-01-01",
      description: "Coffee",
      amountCents: 450,
      type: "DEBIT",
      accountId,
      sourceFile: "old.csv"
    });

    expect(await ingestUpload(makeDb(), upload([coffee]))).toEqual({ inserted: 0, duplicates: 1, rejected: [] });
    expect((await storedTransactions()).map((t) => t.id)).toEqual(["1x2y3z"]);
  });

  it("ingests more rows than fit in one statement or one batch", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ ...coffee, Description: `Coffee ${i}` }));

    expect(await ingestUpload(makeDb(), upload(many))).toEqual({ inserted: 1200, duplicates: 0, rejected: [] });
    expect(await ingestUpload(makeDb(), upload(many))).toEqual({ inserted: 0, duplicates: 1200, rejected: [] });
  });

  it("passes rejected rows through, numbered from the first row under the header, and stores the rest", async () => {
    const rows = [
      coffee,
      { Date: "Saldo inicial", Description: "", Amount: "5000.00" },
      { Date: "2024-01-03", Description: "OXXO", Amount: "" }
    ];

    expect(await ingestUpload(makeDb(), upload(rows))).toEqual({
      inserted: 1,
      duplicates: 0,
      rejected: [
        { row: 2, reason: "invalid-date" },
        { row: 3, reason: "invalid-amount" }
      ]
    });
    expect(await storedTransactions()).toHaveLength(1);
  });

  it("throws NotFoundError for an unknown Account", async () => {
    await expect(ingestUpload(makeDb(), upload([coffee], { accountId: "no-such-account" }))).rejects.toBeInstanceOf(
      NotFoundError
    );
  });

  describe("Sign Convention", () => {
    it("uses the sent Sign Convention and stores it on an Account that has none", async () => {
      await ingestUpload(makeDb(), upload([coffee], { signConvention: "CREDIT" }));

      expect((await storedTransactions()).map((t) => t.type)).toEqual(["CREDIT"]);
      expect(await storedSignConvention()).toBe("CREDIT");
    });

    it("uses the Account's stored Sign Convention and ignores a different one sent", async () => {
      await updateAccount(makeDb(), { id: accountId, positiveAmountType: "DEBIT" });

      await ingestUpload(makeDb(), upload([coffee], { signConvention: "CREDIT" }));

      expect((await storedTransactions()).map((t) => t.type)).toEqual(["DEBIT"]);
      expect(await storedSignConvention()).toBe("DEBIT");
    });

    it("uses the Account's stored Sign Convention when none is sent", async () => {
      await updateAccount(makeDb(), { id: accountId, positiveAmountType: "CREDIT" });

      await ingestUpload(makeDb(), upload([coffee], { signConvention: undefined }));

      expect((await storedTransactions()).map((t) => t.type)).toEqual(["CREDIT"]);
    });

    it("throws InvalidInputError for a single-Amount Statement when neither the Account nor the upload has one", async () => {
      await expect(ingestUpload(makeDb(), upload([coffee], { signConvention: undefined }))).rejects.toBeInstanceOf(
        InvalidInputError
      );
      expect(await storedTransactions()).toEqual([]);
    });

    it("is never needed nor stored for a Debit/Credit Statement", async () => {
      const rows = [
        { Fecha: "2026-01-30", Concepto: "UBER EATS", Cargo: "350.72", Abono: "" },
        { Fecha: "2026-01-31", Concepto: "PAYROLL", Cargo: "", Abono: "1000.00" }
      ];

      await ingestUpload(makeDb(), upload(rows, { headers: dcHeaders, mapping: dcMapping, signConvention: undefined }));
      await ingestUpload(makeDb(), upload(rows, { headers: dcHeaders, mapping: dcMapping, signConvention: "CREDIT" }));

      expect((await storedTransactions()).map((t) => [t.description, t.type])).toEqual([
        ["UBER EATS", "DEBIT"],
        ["PAYROLL", "CREDIT"]
      ]);
      expect(await storedSignConvention()).toBeNull();
    });
  });

  describe("column mapping", () => {
    it("saves a single-Amount mapping and finds it again by the same headers, in any order", async () => {
      await ingestUpload(makeDb(), upload([]));

      expect(await getColumnMapping(makeDb(), ["Amount", "Date", "Description"])).toEqual(aMapping);
    });

    it("saves a Debit/Credit mapping and loads it back as debit-credit", async () => {
      await ingestUpload(makeDb(), upload([], { headers: dcHeaders, mapping: dcMapping }));

      expect(await getColumnMapping(makeDb(), dcHeaders)).toEqual(dcMapping);
    });

    it("replaces an earlier mapping saved under the same headers, including its kind", async () => {
      await ingestUpload(makeDb(), upload([]));
      const remapped = {
        kind: "debit-credit" as const,
        date: "Date",
        description: "Description",
        debit: "Amount",
        credit: "Description"
      };

      await ingestUpload(makeDb(), upload([], { mapping: remapped }));

      expect(await getColumnMapping(makeDb(), headers)).toEqual(remapped);
    });

    it("throws InvalidInputError when the mapping names a column that isn't in the headers, storing nothing", async () => {
      const typo = { ...aMapping, amount: "Amonut" };

      await expect(ingestUpload(makeDb(), upload([coffee], { mapping: typo }))).rejects.toBeInstanceOf(
        InvalidInputError
      );
      expect(await storedTransactions()).toEqual([]);
      expect(await getColumnMapping(makeDb(), headers)).toBeNull();
    });
  });
});

describe("categorizeTransactions", () => {
  async function seed() {
    const db = makeDb();
    const [food] = await db.insert(categories).values({ name: "Food", groupType: "VARIABLE" }).returning();
    await ingestUpload(db, upload([coffee, salary]));
    const [coffeeId, salaryId] = (await storedTransactions()).map((t) => t.id);
    return { db, foodId: food!.id, coffeeId: coffeeId!, salaryId: salaryId! };
  }

  it("files every given transaction under the category and returns the count", async () => {
    const { db, foodId, coffeeId, salaryId } = await seed();

    expect(await categorizeTransactions(db, { ids: [coffeeId, salaryId], categoryId: foodId })).toEqual({
      updated: 2
    });
    const stored = await db.select().from(transactions);
    expect(stored.every((t) => t.categoryId === foodId)).toBe(true);
  });

  it("uncategorizes when categoryId is null", async () => {
    const { db, foodId, coffeeId } = await seed();
    await categorizeTransactions(db, { ids: [coffeeId], categoryId: foodId });

    await categorizeTransactions(db, { ids: [coffeeId], categoryId: null });

    const stored = await db.select().from(transactions).orderBy(transactions.date);
    expect(stored.map((t) => t.categoryId)).toEqual([null, null]);
  });
});
