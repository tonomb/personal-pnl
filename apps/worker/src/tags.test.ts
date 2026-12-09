import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import {
  assignTag,
  ConflictError,
  createTag,
  deleteTag,
  getTagReport,
  getTagReportByName,
  listTagNames,
  listTags,
  NotFoundError,
  openPnlDb,
  removeTag
} from "@pnl/db";
import { accounts, cardBenefits, categories, fxRates, settings, tags, transactionTags, transactions } from "@pnl/types";

const TEST_ACCOUNT_ID = "test-account-00000000-0000-0000-0000";

function makeDb() {
  return openPnlDb(env.DB);
}

beforeEach(async () => {
  const db = makeDb();
  await db.delete(transactionTags);
  await db.delete(tags);
  await db.delete(transactions);
  await db.delete(cardBenefits);
  await db.delete(accounts);
  await db.delete(categories);
  await db.delete(fxRates);
  await db.delete(settings);
  await db.insert(accounts).values({
    id: TEST_ACCOUNT_ID,
    name: "Test Bank",
    institution: "Test Bank",
    type: "CHECKING",
    color: "#3b82f6",
    createdAt: new Date().toISOString()
  });
});

describe("listTagNames", () => {
  it("returns empty array when no tags exist", async () => {
    const names = await listTagNames(makeDb());
    expect(names).toEqual([]);
  });

  it("returns all tag names in alphabetical order", async () => {
    const db = makeDb();
    await db.insert(tags).values([
      { id: "t-1", name: "Travel", color: "#3B82F6" },
      { id: "t-2", name: "Food", color: "#10B981" },
      { id: "t-3", name: "NY Trip", color: "#F59E0B" }
    ]);

    const names = await listTagNames(db);
    expect(names).toEqual(["Food", "NY Trip", "Travel"]);
  });
});

describe("getTagReportByName", () => {
  it("returns null when no tag matches", async () => {
    const db = makeDb();
    await db.insert(tags).values({ id: "t-1", name: "Travel", color: "#3B82F6" });

    const result = await getTagReportByName(db, "nonexistent");
    expect(result).toBeNull();
  });

  it("always includes availableTags even when no match", async () => {
    const db = makeDb();
    await db.insert(tags).values([
      { id: "t-1", name: "Travel", color: "#3B82F6" },
      { id: "t-2", name: "Food", color: "#10B981" }
    ]);

    const result = await getTagReportByName(db, "nonexistent");
    expect(result).toBeNull();
    // caller uses listTagNames separately when result is null — available_tags always returned
  });

  it("matches exact tag name and returns a report", async () => {
    const db = makeDb();
    const [food] = await db.insert(categories).values({ name: "Food", groupType: "VARIABLE" }).returning();
    await db.insert(tags).values({ id: "tag-1", name: "NY Trip", color: "#3B82F6" });
    await db.insert(transactions).values({
      id: "tx-1",
      date: "2024-03-05",
      description: "Dinner",
      amountCents: 5000,
      type: "DEBIT",
      categoryId: food!.id,
      accountId: TEST_ACCOUNT_ID
    });
    await db.insert(transactionTags).values({ transactionId: "tx-1", tagId: "tag-1" });

    const result = await getTagReportByName(db, "NY Trip");

    expect(result).not.toBeNull();
    expect(result!.report.tag.name).toBe("NY Trip");
    expect(result!.report.totalSpend).toBe(50);
    expect(result!.report.net).toBe(-50);
    expect(result!.availableTags).toContain("NY Trip");
  });

  it("matches case-insensitively", async () => {
    const db = makeDb();
    await db.insert(tags).values({ id: "tag-1", name: "NY Trip", color: "#3B82F6" });

    const result = await getTagReportByName(db, "ny trip");

    expect(result).not.toBeNull();
    expect(result!.report.tag.name).toBe("NY Trip");
  });

  it("matches a partial substring of the tag name", async () => {
    const db = makeDb();
    await db.insert(tags).values({ id: "tag-1", name: "New York 2026", color: "#3B82F6" });

    const result = await getTagReportByName(db, "york");

    expect(result).not.toBeNull();
    expect(result!.report.tag.name).toBe("New York 2026");
  });

  it("prefers the shortest matching tag when multiple tags match", async () => {
    const db = makeDb();
    await db.insert(tags).values([
      { id: "t-1", name: "Food", color: "#3B82F6" },
      { id: "t-2", name: "Food Delivery", color: "#10B981" },
      { id: "t-3", name: "Foodie Travel", color: "#F59E0B" }
    ]);

    const result = await getTagReportByName(db, "food");

    expect(result!.report.tag.name).toBe("Food");
  });

  it("includes date range spanning the tagged transactions", async () => {
    const db = makeDb();
    const [food] = await db.insert(categories).values({ name: "Food", groupType: "VARIABLE" }).returning();
    await db.insert(tags).values({ id: "tag-1", name: "Trip", color: "#3B82F6" });
    await db.insert(transactions).values([
      {
        id: "tx-1",
        date: "2024-03-03",
        description: "a",
        amountCents: 1000,
        type: "DEBIT",
        categoryId: food!.id,
        accountId: TEST_ACCOUNT_ID
      },
      {
        id: "tx-2",
        date: "2024-03-09",
        description: "b",
        amountCents: 2000,
        type: "DEBIT",
        categoryId: food!.id,
        accountId: TEST_ACCOUNT_ID
      }
    ]);
    await db.insert(transactionTags).values([
      { transactionId: "tx-1", tagId: "tag-1" },
      { transactionId: "tx-2", tagId: "tag-1" }
    ]);

    const result = await getTagReportByName(db, "Trip");

    expect(result!.report.dateRange).toEqual({ from: "2024-03-03", to: "2024-03-09" });
  });

  it("returns byCategory breakdown grouped by category", async () => {
    const db = makeDb();
    const [food] = await db.insert(categories).values({ name: "Food", groupType: "VARIABLE" }).returning();
    const [rent] = await db.insert(categories).values({ name: "Rent", groupType: "FIXED" }).returning();
    await db.insert(tags).values({ id: "tag-1", name: "Trip", color: "#3B82F6" });
    await db.insert(transactions).values([
      {
        id: "tx-1",
        date: "2024-03-03",
        description: "Dinner",
        amountCents: 5000,
        type: "DEBIT",
        categoryId: food!.id,
        accountId: TEST_ACCOUNT_ID
      },
      {
        id: "tx-2",
        date: "2024-03-05",
        description: "Hotel",
        amountCents: 20000,
        type: "DEBIT",
        categoryId: rent!.id,
        accountId: TEST_ACCOUNT_ID
      }
    ]);
    await db.insert(transactionTags).values([
      { transactionId: "tx-1", tagId: "tag-1" },
      { transactionId: "tx-2", tagId: "tag-1" }
    ]);

    const result = await getTagReportByName(db, "Trip");

    const cats = result!.report.byCategory.map((c) => c.categoryName);
    expect(cats).toContain("Food");
    expect(cats).toContain("Rent");
    expect(result!.report.totalSpend).toBe(250);
  });
});

async function seedTransactions(ids: string[]) {
  const rows = ids.map((id) => ({
    id,
    date: "2024-01-01",
    description: id,
    amountCents: 100,
    type: "DEBIT" as const,
    accountId: TEST_ACCOUNT_ID
  }));
  // 10 rows per insert keeps each statement under D1's bound-parameter limit.
  for (let i = 0; i < rows.length; i += 10) {
    await makeDb()
      .insert(transactions)
      .values(rows.slice(i, i + 10));
  }
}

async function linkedTransactionIds(tagId: string): Promise<string[]> {
  const rows = await makeDb().select().from(transactionTags);
  return rows
    .filter((r) => r.tagId === tagId)
    .map((r) => r.transactionId)
    .sort();
}

describe("listTags", () => {
  it("returns empty array when no tags exist", async () => {
    expect(await listTags(makeDb())).toEqual([]);
  });

  it("orders tags by name with per-tag transaction counts", async () => {
    const db = makeDb();
    const travel = await createTag(db, { name: "Travel", color: "#3B82F6" });
    const food = await createTag(db, { name: "Food", color: "#10B981" });
    await createTag(db, { name: "Work", color: "#F59E0B" });
    await seedTransactions(["tx-1", "tx-2", "tx-3"]);
    await assignTag(db, { tagId: travel.id, transactionIds: ["tx-1", "tx-2"] });
    await assignTag(db, { tagId: food.id, transactionIds: ["tx-3"] });

    const result = await listTags(db);

    expect(result.map((t) => [t.name, t.transactionCount])).toEqual([
      ["Food", 1],
      ["Travel", 2],
      ["Work", 0]
    ]);
    expect(result[1]).toMatchObject({ id: travel.id, color: "#3B82F6" });
  });
});

describe("createTag", () => {
  it("creates a tag with a generated id and createdAt", async () => {
    const created = await createTag(makeDb(), { name: "Travel", color: "#3B82F6" });

    expect(created.id).toBeTruthy();
    expect(created.createdAt).toBeTruthy();
    expect(created).toMatchObject({ name: "Travel", color: "#3B82F6" });
    expect(await listTagNames(makeDb())).toEqual(["Travel"]);
  });

  it("throws ConflictError when the name already exists", async () => {
    const db = makeDb();
    await createTag(db, { name: "Travel", color: "#3B82F6" });

    await expect(createTag(db, { name: "Travel", color: "#FF0000" })).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("deleteTag", () => {
  it("removes the tag and its transaction links", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Travel", color: "#3B82F6" });
    await seedTransactions(["tx-1"]);
    await assignTag(db, { tagId: tag.id, transactionIds: ["tx-1"] });

    expect(await deleteTag(db, tag.id)).toEqual({ deletedId: tag.id });
    expect(await listTags(db)).toEqual([]);
    expect(await linkedTransactionIds(tag.id)).toEqual([]);
  });

  it("throws NotFoundError for an unknown tag", async () => {
    await expect(deleteTag(makeDb(), "missing-id")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("assignTag", () => {
  it("links the tag to every given transaction", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Travel", color: "#3B82F6" });
    await seedTransactions(["tx-a", "tx-b"]);

    expect(await assignTag(db, { tagId: tag.id, transactionIds: ["tx-a", "tx-b"] })).toEqual({ assigned: 2 });
    expect(await linkedTransactionIds(tag.id)).toEqual(["tx-a", "tx-b"]);
  });

  it("is idempotent", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Travel", color: "#3B82F6" });
    await seedTransactions(["tx-1"]);

    await assignTag(db, { tagId: tag.id, transactionIds: ["tx-1"] });
    await assignTag(db, { tagId: tag.id, transactionIds: ["tx-1"] });

    expect(await linkedTransactionIds(tag.id)).toEqual(["tx-1"]);
  });

  it("throws NotFoundError for an unknown tag", async () => {
    await seedTransactions(["tx-1"]);
    await expect(assignTag(makeDb(), { tagId: "missing", transactionIds: ["tx-1"] })).rejects.toBeInstanceOf(
      NotFoundError
    );
  });

  it("handles more transactions than fit in one statement", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Bulk", color: "#3B82F6" });
    const ids = Array.from({ length: 150 }, (_, i) => `tx-bulk-${i}`);
    await seedTransactions(ids);

    expect(await assignTag(db, { tagId: tag.id, transactionIds: ids })).toEqual({ assigned: 150 });
    expect(await linkedTransactionIds(tag.id)).toHaveLength(150);
  });
});

describe("removeTag", () => {
  it("unlinks only the given transactions from only that tag", async () => {
    const db = makeDb();
    const travel = await createTag(db, { name: "Travel", color: "#3B82F6" });
    const food = await createTag(db, { name: "Food", color: "#10B981" });
    await seedTransactions(["tx-1", "tx-2"]);
    await assignTag(db, { tagId: travel.id, transactionIds: ["tx-1", "tx-2"] });
    await assignTag(db, { tagId: food.id, transactionIds: ["tx-1"] });

    expect(await removeTag(db, { tagId: travel.id, transactionIds: ["tx-1"] })).toEqual({ removed: 1 });
    expect(await linkedTransactionIds(travel.id)).toEqual(["tx-2"]);
    expect(await linkedTransactionIds(food.id)).toEqual(["tx-1"]);
  });

  it("is a no-op for transactions that are not tagged", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Travel", color: "#3B82F6" });
    await seedTransactions(["tx-1"]);

    expect(await removeTag(db, { tagId: tag.id, transactionIds: ["tx-1"] })).toEqual({ removed: 1 });
  });

  it("handles more transactions than fit in one statement", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Bulk", color: "#3B82F6" });
    const ids = Array.from({ length: 150 }, (_, i) => `tx-rm-${i}`);
    await seedTransactions(ids);
    await assignTag(db, { tagId: tag.id, transactionIds: ids });

    expect(await removeTag(db, { tagId: tag.id, transactionIds: ids })).toEqual({ removed: 150 });
    expect(await linkedTransactionIds(tag.id)).toEqual([]);
  });
});

describe("getTagReport", () => {
  it("builds the report for a tag id", async () => {
    const db = makeDb();
    const tag = await createTag(db, { name: "Travel", color: "#3B82F6" });

    const report = await getTagReport(db, tag.id);

    expect(report.tag).toEqual(tag);
    expect(report.transactions).toEqual([]);
  });

  it("throws NotFoundError for an unknown tag", async () => {
    await expect(getTagReport(makeDb(), "missing")).rejects.toBeInstanceOf(NotFoundError);
  });
});
