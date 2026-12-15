import { and, eq, inArray, isNull } from "drizzle-orm";

import { accounts, cardBenefits } from "@pnl/types";

import { NotFoundError } from "./errors";

import type {
  Account,
  AccountWithBenefits,
  CardBenefit,
  CreateAccountInput,
  CreateCardBenefitInput,
  UpdateAccountInput,
  UpdateCardBenefitInput,
  UpsertCardBenefitInput
} from "@pnl/types";
import type { PnlDb } from "./client";

/** Every Account in creation order, each with its card benefits attached. */
export async function listAccounts(db: PnlDb): Promise<AccountWithBenefits[]> {
  const accs = await db.select().from(accounts).orderBy(accounts.createdAt);
  if (accs.length === 0) return [];
  const benefits = await db
    .select()
    .from(cardBenefits)
    .where(
      inArray(
        cardBenefits.accountId,
        accs.map((a) => a.id)
      )
    );
  const byAccount = new Map<string, CardBenefit[]>();
  for (const b of benefits) {
    const list = byAccount.get(b.accountId) ?? [];
    list.push(b);
    byAccount.set(b.accountId, list);
  }
  return accs.map((a) => ({ ...a, benefits: byAccount.get(a.id) ?? [] }));
}

export async function createAccount(db: PnlDb, input: CreateAccountInput): Promise<AccountWithBenefits> {
  const [created] = await db
    .insert(accounts)
    .values({ id: crypto.randomUUID(), ...input })
    .returning();
  return { ...created!, benefits: [] };
}

/** Patch an Account. Throws NotFoundError for an unknown id. */
export async function updateAccount(db: PnlDb, input: UpdateAccountInput): Promise<Account> {
  const { id, ...patch } = input;
  const [updated] = await db.update(accounts).set(patch).where(eq(accounts.id, id)).returning();
  if (!updated) throw new NotFoundError(`Account ${id} not found`);
  return updated;
}

/** Delete an Account; its card benefits go with it (FK cascade). Throws NotFoundError for an unknown id. */
export async function deleteAccount(db: PnlDb, id: string): Promise<{ deletedId: string }> {
  const [deleted] = await db.delete(accounts).where(eq(accounts.id, id)).returning({ id: accounts.id });
  if (!deleted) throw new NotFoundError(`Account ${id} not found`);
  return { deletedId: deleted.id };
}

/**
 * Remember an Account's Sign Convention the first time an upload tells us it.
 * Never overwrites a convention the Account already has.
 */
export async function rememberSignConvention(
  db: PnlDb,
  accountId: string,
  positiveAmountType: NonNullable<Account["positiveAmountType"]>
): Promise<void> {
  await db
    .update(accounts)
    .set({ positiveAmountType })
    .where(and(eq(accounts.id, accountId), isNull(accounts.positiveAmountType)));
}

/** All card benefits, ordered by account then Group. */
export async function listCardBenefits(db: PnlDb): Promise<CardBenefit[]> {
  return db.select().from(cardBenefits).orderBy(cardBenefits.accountId, cardBenefits.categoryGroup);
}

export async function addCardBenefit(db: PnlDb, input: CreateCardBenefitInput): Promise<CardBenefit> {
  const [created] = await db
    .insert(cardBenefits)
    .values({ id: crypto.randomUUID(), ...input })
    .returning();
  return created!;
}

/**
 * Set the benefit for an account + Group, replacing any existing one (one
 * benefit per account per Group).
 */
export async function upsertCardBenefit(db: PnlDb, input: UpsertCardBenefitInput): Promise<CardBenefit> {
  const [result] = await db
    .insert(cardBenefits)
    .values({ id: crypto.randomUUID(), ...input })
    .onConflictDoUpdate({
      target: [cardBenefits.accountId, cardBenefits.categoryGroup],
      set: { rewardType: input.rewardType, rewardRate: input.rewardRate, notes: input.notes ?? null }
    })
    .returning();
  return result!;
}

/** Patch a card benefit; an empty patch returns it unchanged. Throws NotFoundError for an unknown id. */
export async function updateCardBenefit(db: PnlDb, input: UpdateCardBenefitInput): Promise<CardBenefit> {
  const { id, ...patch } = input;
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const [row] =
    Object.keys(set).length === 0
      ? await db.select().from(cardBenefits).where(eq(cardBenefits.id, id)).limit(1)
      : await db.update(cardBenefits).set(set).where(eq(cardBenefits.id, id)).returning();
  if (!row) throw new NotFoundError(`Card benefit ${id} not found`);
  return row;
}

/** Throws NotFoundError for an unknown id. */
export async function deleteCardBenefit(db: PnlDb, id: string): Promise<{ deletedId: string }> {
  const [deleted] = await db.delete(cardBenefits).where(eq(cardBenefits.id, id)).returning({ id: cardBenefits.id });
  if (!deleted) throw new NotFoundError(`Card benefit ${id} not found`);
  return { deletedId: deleted.id };
}
