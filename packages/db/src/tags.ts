import { and, asc, count, eq, inArray, sql } from "drizzle-orm";

import { centsToAmount } from "@pnl/money";
import { summarizeTagRows } from "@pnl/engine";
import { accounts, categories, tags, transactionTags, transactions } from "@pnl/types";

import { batchChunked, insertParamsPerRow } from "./batch";
import { monthOf } from "./dialect";
import { ConflictError, isUniqueViolation, NotFoundError } from "./errors";
import { loadFxContext } from "./fx";

import type { TagReportRow } from "@pnl/engine";
import type {
  CreateTagInput,
  Tag,
  TagLinkInput,
  TagReport,
  TagReportByNameResult,
  TagReportTransaction,
  TagWithCount
} from "@pnl/types";
import type { PnlDb } from "./client";

/** No Tag name contains the searched text. Carries every Tag name so callers can suggest one. */
export class TagNotMatchedError extends NotFoundError {
  readonly availableTags: string[];

  constructor(name: string, availableTags: string[]) {
    super(`No tag matches "${name}"`);
    this.name = "TagNotMatchedError";
    this.availableTags = availableTags;
  }
}

/**
 * All tags for the given transactions, keyed by transaction id.
 */
export async function tagsByTransactionId(db: PnlDb, txIds: string[]): Promise<Map<string, Tag[]>> {
  const tagsByTx = new Map<string, Tag[]>();
  if (txIds.length === 0) return tagsByTx;

  type TagJoinRow = { transactionId: string; id: string; name: string; color: string; createdAt: string };
  const tagRowsBatched = (await batchChunked(db, txIds, { paramsPerRow: 1 }, (chunk) =>
    db
      .select({
        transactionId: transactionTags.transactionId,
        id: tags.id,
        name: tags.name,
        color: tags.color,
        createdAt: tags.createdAt
      })
      .from(transactionTags)
      .innerJoin(tags, eq(tags.id, transactionTags.tagId))
      .where(inArray(transactionTags.transactionId, chunk))
  )) as TagJoinRow[][];
  for (const row of tagRowsBatched.flat()) {
    const { transactionId, ...t } = row;
    const list = tagsByTx.get(transactionId) ?? [];
    list.push(t);
    tagsByTx.set(transactionId, list);
  }
  return tagsByTx;
}

/**
 * The single tag-report builder (previously duplicated verbatim in the tRPC
 * router and the MCP path). Totals are converted to the base currency and
 * follow the direction-from-category rule (ADR-0002); the transaction list
 * stays in each row's original currency.
 */
async function buildTagReport(db: PnlDb, tag: Tag): Promise<TagReport> {
  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      month: monthOf(transactions.date),
      description: transactions.description,
      amountCents: transactions.amountCents,
      currency: accounts.currency,
      type: transactions.type,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      sourceFile: transactions.sourceFile,
      rawRow: transactions.rawRow,
      createdAt: transactions.createdAt,
      categoryName: categories.name,
      categoryGroupType: categories.groupType
    })
    .from(transactions)
    .innerJoin(transactionTags, eq(transactionTags.transactionId, transactions.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(eq(transactionTags.tagId, tag.id))
    .orderBy(transactions.date);

  const tagsByTx = await tagsByTransactionId(
    db,
    rows.map((r) => r.id)
  );

  const fx = await loadFxContext(
    db,
    rows.map((r) => ({ month: r.month, currency: r.currency }))
  );

  const summaryRows: TagReportRow[] = rows.map((r) => ({
    date: r.date,
    cents: fx.toBaseCents(r.amountCents, r.month, r.currency),
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    groupType: r.categoryGroupType as TagReportRow["groupType"]
  }));
  const summary = summarizeTagRows(summaryRows);

  const txTransactions: TagReportTransaction[] = rows.map(
    ({ categoryName: _n, categoryGroupType: _g, month: _m, amountCents, ...t }) => ({
      ...t,
      amount: centsToAmount(amountCents),
      tags: tagsByTx.get(t.id) ?? [tag]
    })
  );

  return {
    tag,
    currency: fx.baseCurrency,
    totalIncome: summary.totalIncome,
    totalSpend: summary.totalSpend,
    net: summary.net,
    byCategory: summary.byCategory,
    transactions: txTransactions,
    dateRange: summary.dateRange
  };
}

export async function listTagNames(db: PnlDb): Promise<string[]> {
  const rows = await db.select({ name: tags.name }).from(tags).orderBy(asc(tags.name));
  return rows.map((r) => r.name);
}

async function findTagByName(db: PnlDb, name: string): Promise<Tag | null> {
  const [tag] = await db
    .select()
    .from(tags)
    .where(sql`LOWER(${tags.name}) LIKE LOWER('%' || ${name} || '%')`)
    .orderBy(sql`LENGTH(${tags.name}) ASC`)
    .limit(1);
  return tag ?? null;
}

/**
 * The report for the shortest Tag whose name contains `name` (case-insensitive),
 * plus every Tag name. Throws TagNotMatchedError, carrying those names, on a miss.
 */
export async function getTagReportByName(db: PnlDb, name: string): Promise<TagReportByNameResult> {
  const availableTags = await listTagNames(db);
  const tag = await findTagByName(db, name);
  if (!tag) throw new TagNotMatchedError(name, availableTags);

  const report = await buildTagReport(db, tag);
  return { report, availableTags };
}

/** Every Tag ordered by name, with how many Transactions carry it. */
export async function listTags(db: PnlDb): Promise<TagWithCount[]> {
  return db
    .select({
      id: tags.id,
      name: tags.name,
      color: tags.color,
      createdAt: tags.createdAt,
      transactionCount: count(transactionTags.transactionId)
    })
    .from(tags)
    .leftJoin(transactionTags, eq(transactionTags.tagId, tags.id))
    .groupBy(tags.id)
    .orderBy(tags.name);
}

/** Throws ConflictError when a Tag with that name already exists. */
export async function createTag(db: PnlDb, input: CreateTagInput): Promise<Tag> {
  try {
    const [created] = await db
      .insert(tags)
      .values({ id: crypto.randomUUID(), name: input.name, color: input.color })
      .returning();
    return created!;
  } catch (err) {
    if (isUniqueViolation(err, "tags", "name")) {
      throw new ConflictError(`Tag name "${input.name}" already exists`);
    }
    throw err;
  }
}

/** Delete a Tag; its Transaction links go with it (FK cascade). Throws NotFoundError for an unknown id. */
export async function deleteTag(db: PnlDb, id: string): Promise<{ deletedId: string }> {
  const [deleted] = await db.delete(tags).where(eq(tags.id, id)).returning({ id: tags.id });
  if (!deleted) throw new NotFoundError(`Tag ${id} not found`);
  return { deletedId: deleted.id };
}

/** Link a Tag to Transactions; already-linked pairs are left alone. Throws NotFoundError for an unknown Tag. */
export async function assignTag(db: PnlDb, input: TagLinkInput): Promise<{ assigned: number }> {
  await getTag(db, input.tagId);
  const rows = input.transactionIds.map((transactionId) => ({ transactionId, tagId: input.tagId }));
  await batchChunked(db, rows, { paramsPerRow: insertParamsPerRow(transactionTags) }, (chunk) =>
    db
      .insert(transactionTags)
      .values(chunk)
      .onConflictDoNothing({ target: [transactionTags.transactionId, transactionTags.tagId] })
  );
  return { assigned: input.transactionIds.length };
}

/** Unlink a Tag from Transactions. Pairs that were not linked are ignored. */
export async function removeTag(db: PnlDb, input: TagLinkInput): Promise<{ removed: number }> {
  await batchChunked(db, input.transactionIds, { paramsPerRow: 1, fixedParams: 1 }, (chunk) =>
    db
      .delete(transactionTags)
      .where(and(eq(transactionTags.tagId, input.tagId), inArray(transactionTags.transactionId, chunk)))
  );
  return { removed: input.transactionIds.length };
}

/** The report for one Tag. Throws NotFoundError for an unknown id. */
export async function getTagReport(db: PnlDb, tagId: string): Promise<TagReport> {
  return buildTagReport(db, await getTag(db, tagId));
}

async function getTag(db: PnlDb, id: string): Promise<Tag> {
  const [tag] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);
  if (!tag) throw new NotFoundError(`Tag ${id} not found`);
  return tag;
}
