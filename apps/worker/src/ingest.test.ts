import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import {
  categorizeTransactions,
  createAccount,
  getColumnMapping,
  ingestUpload,
  listAccounts,
  openPnlDb
} from "@pnl/db";
import { accounts, categories, columnMappings, transactions } from "@pnl/types";

function makeDb() {
  return openPnlDb(env.DB);
}

const aMapping = {
  fileFingerprint: "bank-fp",
  dateCol: "Date",
  descriptionCol: "Description",
  amountCol: "Amount"
};

const tx1 = {
  id: "hash-1",
  date: "2024-01-01",
  description: "Coffee",
  amount: 4.5,
  type: "DEBIT" as const,
  sourceFile: "bank.csv",
  rawRow: "{}",
  createdAt: new Date().toISOString()
};

const tx2 = { ...tx1, id: "hash-2", date: "2024-01-02", description: "Salary", amount: 1000, type: "CREDIT" as const };

let accountId: string;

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
  it("returns null for an unknown fingerprint", async () => {
    expect(await getColumnMapping(makeDb(), "unknown")).toBeNull();
  });
});

describe("ingestUpload", () => {
  it("inserts new transactions under the account, in integer cents", async () => {
    const db = makeDb();

    const result = await ingestUpload(db, { transactions: [tx1, tx2], mapping: aMapping, accountId });

    expect(result).toEqual({ inserted: 2, duplicates: 0 });
    const stored = await db.select().from(transactions).orderBy(transactions.date);
    expect(stored.map((t) => [t.id, t.accountId, t.amountCents])).toEqual([
      ["hash-1", accountId, 450],
      ["hash-2", accountId, 100000]
    ]);
  });

  it("skips transactions already stored", async () => {
    const db = makeDb();
    await ingestUpload(db, { transactions: [tx1, tx2], mapping: aMapping, accountId });

    const result = await ingestUpload(db, { transactions: [tx1, tx2], mapping: aMapping, accountId });

    expect(result).toEqual({ inserted: 0, duplicates: 2 });
  });

  it("ingests more rows than fit in one statement or one batch", async () => {
    const db = makeDb();
    const many = Array.from({ length: 1200 }, (_, i) => ({ ...tx1, id: `bulk-${i}` }));

    const result = await ingestUpload(db, { transactions: many, mapping: aMapping, accountId });

    expect(result).toEqual({ inserted: 1200, duplicates: 0 });
    expect(await ingestUpload(db, { transactions: many, mapping: aMapping, accountId })).toEqual({
      inserted: 0,
      duplicates: 1200
    });
  });

  it("saves the column mapping, replacing an earlier one with the same fingerprint", async () => {
    const db = makeDb();
    await ingestUpload(db, { transactions: [], mapping: aMapping, accountId });
    expect(await getColumnMapping(db, "bank-fp")).toMatchObject({ dateCol: "Date", amountCol: "Amount" });

    await ingestUpload(db, { transactions: [], mapping: { ...aMapping, amountCol: "Monto" }, accountId });

    expect((await getColumnMapping(db, "bank-fp"))?.amountCol).toBe("Monto");
  });

  it("remembers the sign convention on an account that has none", async () => {
    const db = makeDb();

    await ingestUpload(db, { transactions: [tx1], mapping: aMapping, accountId, positiveAmountType: "DEBIT" });

    expect((await listAccounts(db))[0]!.positiveAmountType).toBe("DEBIT");
  });

  it("does not overwrite a sign convention the account already has", async () => {
    const db = makeDb();
    await ingestUpload(db, { transactions: [], mapping: aMapping, accountId, positiveAmountType: "DEBIT" });

    await ingestUpload(db, { transactions: [tx1], mapping: aMapping, accountId, positiveAmountType: "CREDIT" });

    expect((await listAccounts(db))[0]!.positiveAmountType).toBe("DEBIT");
  });
});

describe("categorizeTransactions", () => {
  async function seed() {
    const db = makeDb();
    const [food] = await db.insert(categories).values({ name: "Food", groupType: "VARIABLE" }).returning();
    await ingestUpload(db, { transactions: [tx1, tx2], mapping: aMapping, accountId });
    return { db, foodId: food!.id };
  }

  it("files every given transaction under the category and returns the count", async () => {
    const { db, foodId } = await seed();

    expect(await categorizeTransactions(db, { ids: ["hash-1", "hash-2"], categoryId: foodId })).toEqual({
      updated: 2
    });
    const stored = await db.select().from(transactions);
    expect(stored.every((t) => t.categoryId === foodId)).toBe(true);
  });

  it("uncategorizes when categoryId is null", async () => {
    const { db, foodId } = await seed();
    await categorizeTransactions(db, { ids: ["hash-1"], categoryId: foodId });

    await categorizeTransactions(db, { ids: ["hash-1"], categoryId: null });

    const stored = await db.select().from(transactions).orderBy(transactions.date);
    expect(stored.map((t) => t.categoryId)).toEqual([null, null]);
  });
});
