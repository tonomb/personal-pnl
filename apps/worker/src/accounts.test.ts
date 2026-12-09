import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import {
  addCardBenefit,
  createAccount,
  deleteAccount,
  deleteCardBenefit,
  listAccounts,
  listCardBenefits,
  NotFoundError,
  openPnlDb,
  updateAccount,
  updateCardBenefit,
  upsertCardBenefit
} from "@pnl/db";
import { accounts, cardBenefits, transactions } from "@pnl/types";

function makeDb() {
  return openPnlDb(env.DB);
}

const aAccount = {
  name: "Chase Sapphire",
  institution: "Chase",
  type: "CREDIT" as const,
  last4: "1234",
  color: "#3b82f6"
};

beforeEach(async () => {
  const db = makeDb();
  await db.delete(transactions);
  await db.delete(cardBenefits);
  await db.delete(accounts);
});

describe("listAccounts", () => {
  it("returns empty array when no accounts exist", async () => {
    expect(await listAccounts(makeDb())).toEqual([]);
  });

  it("returns a created account with an empty benefits array", async () => {
    const db = makeDb();
    await createAccount(db, aAccount);

    const result = await listAccounts(db);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: "Chase Sapphire",
      institution: "Chase",
      type: "CREDIT",
      last4: "1234",
      color: "#3b82f6",
      benefits: []
    });
  });

  it("attaches each account's own card benefits", async () => {
    const db = makeDb();
    const a1 = await createAccount(db, aAccount);
    const a2 = await createAccount(db, { ...aAccount, name: "Amex Gold", last4: "5678" });
    await addCardBenefit(db, { accountId: a1.id, categoryGroup: "FIXED", rewardType: "POINTS", rewardRate: 3.0 });
    await addCardBenefit(db, { accountId: a2.id, categoryGroup: "VARIABLE", rewardType: "CASHBACK", rewardRate: 0.05 });

    const result = await listAccounts(db);
    const r1 = result.find((a) => a.id === a1.id)!;
    const r2 = result.find((a) => a.id === a2.id)!;

    expect(r1.benefits.map((b) => b.rewardType)).toEqual(["POINTS"]);
    expect(r2.benefits.map((b) => b.rewardType)).toEqual(["CASHBACK"]);
    expect(r2.benefits[0]!.rewardRate).toBe(0.05);
  });
});

describe("createAccount", () => {
  it("creates the account with a generated id and no benefits", async () => {
    const created = await createAccount(makeDb(), aAccount);

    expect(created.id).toBeTruthy();
    expect(created).toMatchObject({ name: "Chase Sapphire", type: "CREDIT", last4: "1234", benefits: [] });
  });

  it("stores a null last4 when omitted, and defaults currency to MXN", async () => {
    const { last4: _omit, ...noLast4 } = aAccount;
    const created = await createAccount(makeDb(), noLast4);

    expect(created.last4).toBeNull();
    expect(created.currency).toBe("MXN");
  });
});

describe("updateAccount", () => {
  it("patches only the given fields", async () => {
    const db = makeDb();
    const created = await createAccount(db, aAccount);

    const updated = await updateAccount(db, { id: created.id, name: "Chase Freedom", color: "#ef4444" });

    expect(updated).toMatchObject({ name: "Chase Freedom", color: "#ef4444", institution: "Chase" });
  });

  it("throws NotFoundError for an unknown account", async () => {
    await expect(updateAccount(makeDb(), { id: "ghost", name: "X" })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("deleteAccount", () => {
  it("removes the account and returns its id", async () => {
    const db = makeDb();
    const created = await createAccount(db, aAccount);

    expect(await deleteAccount(db, created.id)).toEqual({ deletedId: created.id });
    expect(await listAccounts(db)).toEqual([]);
  });

  it("cascades to the account's card benefits", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    await addCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });

    await deleteAccount(db, account.id);

    expect(await listCardBenefits(db)).toEqual([]);
  });

  it("throws NotFoundError for an unknown account", async () => {
    await expect(deleteAccount(makeDb(), "ghost")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("card benefits", () => {
  it("addCardBenefit creates a benefit with a generated id", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);

    const benefit = await addCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });

    expect(benefit.id).toBeTruthy();
    expect(benefit).toMatchObject({
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });
  });

  it("updateCardBenefit patches only the given fields", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    const benefit = await addCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });

    const updated = await updateCardBenefit(db, { id: benefit.id, rewardRate: 0.05, rewardType: "POINTS" });

    expect(updated).toMatchObject({ rewardRate: 0.05, rewardType: "POINTS", categoryGroup: "VARIABLE" });
  });

  it("updateCardBenefit with an empty patch returns the benefit unchanged", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    const benefit = await addCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });

    expect(await updateCardBenefit(db, { id: benefit.id })).toEqual(benefit);
  });

  it("updateCardBenefit throws NotFoundError for an unknown benefit, with or without a patch", async () => {
    const db = makeDb();
    await expect(updateCardBenefit(db, { id: "ghost" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateCardBenefit(db, { id: "ghost", rewardRate: 1 })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("deleteCardBenefit removes the benefit and returns its id", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    const benefit = await addCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });

    expect(await deleteCardBenefit(db, benefit.id)).toEqual({ deletedId: benefit.id });
    expect((await listAccounts(db))[0]!.benefits).toEqual([]);
  });

  it("deleteCardBenefit throws NotFoundError for an unknown benefit", async () => {
    await expect(deleteCardBenefit(makeDb(), "ghost")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("listCardBenefits returns benefits across accounts", async () => {
    const db = makeDb();
    const a1 = await createAccount(db, aAccount);
    const a2 = await createAccount(db, { ...aAccount, name: "Amex Gold" });
    await upsertCardBenefit(db, {
      accountId: a1.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03
    });
    await upsertCardBenefit(db, { accountId: a2.id, categoryGroup: "FIXED", rewardType: "POINTS", rewardRate: 3.0 });

    expect(await listCardBenefits(db)).toHaveLength(2);
  });
});

describe("upsertCardBenefit", () => {
  it("creates a benefit when none exists for the account + group", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);

    const benefit = await upsertCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.03,
      notes: "3% on dining"
    });

    expect(benefit.id).toBeTruthy();
    expect(benefit).toMatchObject({ rewardType: "CASHBACK", rewardRate: 0.03, notes: "3% on dining" });
  });

  it("updates the existing row for the same account + group", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    const first = await upsertCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "CASHBACK",
      rewardRate: 0.02
    });

    const updated = await upsertCardBenefit(db, {
      accountId: account.id,
      categoryGroup: "VARIABLE",
      rewardType: "POINTS",
      rewardRate: 3.0,
      notes: "upgraded"
    });

    expect(updated).toMatchObject({ id: first.id, rewardType: "POINTS", rewardRate: 3.0, notes: "upgraded" });
    expect(await listCardBenefits(db)).toHaveLength(1);
  });

  it("keeps one row per group on the same account", async () => {
    const db = makeDb();
    const account = await createAccount(db, aAccount);
    for (const categoryGroup of ["VARIABLE", "FIXED", "INCOME"] as const) {
      await upsertCardBenefit(db, { accountId: account.id, categoryGroup, rewardType: "CASHBACK", rewardRate: 0.01 });
    }

    expect(await listCardBenefits(db)).toHaveLength(3);
  });
});
