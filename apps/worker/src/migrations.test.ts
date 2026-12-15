import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import type { D1Migration } from "cloudflare:test";

// Runs the natural-key migration (ADR-0005) on a database that has every
// earlier migration applied and Transactions stored the old way, without
// `occurrence`. `env.DB` already has all migrations, so this uses its own D1.
const NATURAL_KEY_MIGRATION = "0008_transaction_natural_key.sql";

const migrations: D1Migration[] = JSON.parse(env.TEST_MIGRATIONS);
const before = migrations.filter((m) => m.name < NATURAL_KEY_MIGRATION);
const naturalKey = migrations.filter((m) => m.name === NATURAL_KEY_MIGRATION);

const db = env.MIGRATION_TEST_DB;

type LegacyRow = [id: string, account: string, date: string, description: string, cents: number, createdAt: string];

async function seedLegacyTransactions(rows: LegacyRow[]) {
  await db.batch([
    db.prepare(
      "INSERT INTO accounts (id, name, institution, type, created_at) VALUES ('acc-1', 'Debit', 'Bank', 'CHECKING', '2026-01-01'), ('acc-2', 'Credit', 'Bank', 'CREDIT', '2026-01-01')"
    ),
    ...rows.map(([id, account, date, description, cents, createdAt]) =>
      db
        .prepare(
          "INSERT INTO transactions (id, date, description, amount_cents, type, account_id, created_at) VALUES (?, ?, ?, ?, 'DEBIT', ?, ?)"
        )
        .bind(id, date, description, cents, account, createdAt)
    )
  ]);
}

async function occurrences(): Promise<Record<string, number>> {
  const { results } = await db
    .prepare("SELECT id, occurrence FROM transactions")
    .all<{ id: string; occurrence: number }>();
  return Object.fromEntries(results.map((r) => [r.id, r.occurrence]));
}

beforeEach(async () => {
  expect(naturalKey).toHaveLength(1);
  await applyD1Migrations(db, before);
});

describe("migration 0008: Transaction natural key", () => {
  it("numbers identical Transactions per Account by creation time, then id", async () => {
    await seedLegacyTransactions([
      // Two equal tolls on one day, stored by one upload (same created_at): ordered by id.
      ["toll-b", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"],
      ["toll-a", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"],
      // A third, from a later upload: numbered after them even though its id sorts first.
      ["toll-0", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-03-01T00:00:00.000Z"],
      // The same charge on another Account starts its own numbering.
      ["toll-acc2", "acc-2", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"],
      // Differs only in cents, date or description: separate Transactions.
      ["toll-12", "acc-1", "2026-01-30", "PASE SANTA FE", 1200, "2026-02-01T00:00:00.000Z"],
      ["toll-31", "acc-1", "2026-01-31", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"],
      ["coffee", "acc-1", "2026-01-30", "COFFEE", 1100, "2026-02-01T00:00:00.000Z"]
    ]);

    await applyD1Migrations(db, naturalKey);

    expect(await occurrences()).toEqual({
      "toll-a": 1,
      "toll-b": 2,
      "toll-0": 3,
      "toll-acc2": 1,
      "toll-12": 1,
      "toll-31": 1,
      coffee: 1
    });
  });

  it("leaves ids, Category assignments and Tag links untouched", async () => {
    await seedLegacyTransactions([
      ["legacy-hash-1", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"],
      ["legacy-hash-2", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"]
    ]);
    await db.batch([
      db.prepare("INSERT INTO categories (id, name, group_type) VALUES (100, 'Tolls', 'VARIABLE')"),
      db.prepare("UPDATE transactions SET category_id = 100 WHERE id = 'legacy-hash-2'"),
      db.prepare("INSERT INTO tags (id, name, color, created_at) VALUES ('trip', 'Trip', '#3B82F6', '2026-01-01')"),
      db.prepare("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ('legacy-hash-2', 'trip')")
    ]);

    await applyD1Migrations(db, naturalKey);

    const { results } = await db
      .prepare(
        "SELECT t.id, t.category_id AS categoryId, tt.tag_id AS tagId FROM transactions t LEFT JOIN transaction_tags tt ON tt.transaction_id = t.id ORDER BY t.id"
      )
      .all();
    expect(results).toEqual([
      { id: "legacy-hash-1", categoryId: null, tagId: null },
      { id: "legacy-hash-2", categoryId: 100, tagId: "trip" }
    ]);
  });

  it("refuses a second Transaction with the same natural key", async () => {
    await seedLegacyTransactions([["first", "acc-1", "2026-01-30", "PASE SANTA FE", 1100, "2026-02-01T00:00:00.000Z"]]);
    await applyD1Migrations(db, naturalKey);

    await expect(
      db
        .prepare(
          "INSERT INTO transactions (id, date, description, amount_cents, type, account_id, occurrence, created_at) VALUES ('second', '2026-01-30', 'PASE SANTA FE', 1100, 'DEBIT', 'acc-1', 1, '2026-03-01')"
        )
        .run()
    ).rejects.toThrow(/UNIQUE constraint failed/);
  });
});
