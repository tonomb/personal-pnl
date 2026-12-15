import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { deleteFxRate, InvalidInputError, listFxRates, NotFoundError, openPnlDb, upsertFxRate } from "@pnl/db";
import { fxRates, settings } from "@pnl/types";

function makeDb() {
  return openPnlDb(env.DB);
}

beforeEach(async () => {
  const db = makeDb();
  await db.delete(fxRates);
  await db.delete(settings);
});

describe("upsertFxRate", () => {
  it("throws InvalidInputError for a rate from the base currency to itself", async () => {
    await expect(upsertFxRate(makeDb(), { month: "2026-03", currency: "MXN", rate: 1 })).rejects.toBeInstanceOf(
      InvalidInputError
    );
  });
});

describe("deleteFxRate", () => {
  it("deletes a rate and reports its id", async () => {
    const db = makeDb();
    const rate = await upsertFxRate(db, { month: "2026-03", currency: "USD", rate: 17.25 });

    expect(await deleteFxRate(db, rate.id)).toEqual({ deletedId: rate.id });
    expect((await listFxRates(db)).rates).toEqual([]);
  });

  it("throws NotFoundError for an unknown id", async () => {
    await expect(deleteFxRate(makeDb(), 99999)).rejects.toBeInstanceOf(NotFoundError);
  });
});
