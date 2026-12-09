import { initTRPC, TRPCError } from "@trpc/server";
import { WorkersLogger } from "workers-tagged-logger";
import { z } from "zod";

import {
  addCardBenefit,
  assignTag,
  buildTagReport,
  categorizeTransactions,
  computeKpiSummary,
  computeMonthlyPnl,
  computePnlReport,
  ConflictError,
  createAccount,
  createCategory,
  createTag,
  deleteAccount,
  deleteCardBenefit,
  deleteCategory,
  deleteFxRate,
  deleteTag,
  findTagByName,
  FxRateMissingError,
  getColumnMapping,
  getSettings,
  getTagReport,
  groupedTransactions,
  ingestUpload,
  listAccounts,
  listCardBenefits,
  listCategories,
  listFxRates,
  listTags,
  listTransactionsWithTags,
  NotFoundError,
  removeTag,
  updateAccount,
  updateCardBenefit,
  updateCategory,
  updateSettings,
  upsertCardBenefit,
  upsertFxRate
} from "@pnl/db";
import type { GroupedTransactionsResult, KpiSummary } from "@pnl/types";
import {
  assignTagInputSchema,
  categorizeInputSchema,
  createAccountInputSchema,
  createCardBenefitInputSchema,
  createCategoryInputSchema,
  createTagInputSchema,
  deleteAccountInputSchema,
  deleteCardBenefitInputSchema,
  deleteCategoryInputSchema,
  deleteFxRateInputSchema,
  deleteTagInputSchema,
  insertColumnMappingSchema,
  pnlGetKpisInputSchema,
  pnlGetMonthInputSchema,
  pnlGetReportInputSchema,
  removeTagInputSchema,
  tagGetReportByNameInputSchema,
  tagGetReportInputSchema,
  transactionGroupedInputSchema,
  transactionInputSchema,
  transactionListInputSchema,
  transactionTypeSchema,
  updateAccountInputSchema,
  updateCardBenefitInputSchema,
  updateCategoryInputSchema,
  updateSettingsInputSchema,
  upsertCardBenefitInputSchema,
  upsertFxRateInputSchema
} from "@pnl/types";

import type { TRPCContext } from "./trpc-context";

const logger = new WorkersLogger();

const t = initTRPC.context<TRPCContext>().create({
  errorFormatter({ shape, error }) {
    // Missing FX rates hard-error with the exact pairs to fix (ADR-0003);
    // expose them structurally so clients can prompt "add a rate for USD 2026-03".
    if (error.cause instanceof FxRateMissingError) {
      return { ...shape, data: { ...shape.data, missingFxRates: error.cause.missing } };
    }
    return shape;
  }
});

export const router = t.router;

// `@pnl/db` reports failures as typed errors; map the type to a tRPC code here
// so procedures never inspect messages or driver errors.
export const publicProcedure = t.procedure.use(async ({ next }) => {
  const result = await next();
  if (!result.ok) {
    const cause = result.error.cause;
    if (cause instanceof NotFoundError) {
      throw new TRPCError({ code: "NOT_FOUND", message: cause.message, cause });
    }
    if (cause instanceof ConflictError) {
      throw new TRPCError({ code: "CONFLICT", message: cause.message, cause });
    }
  }
  return result;
});

async function withFxErrorMapped<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof FxRateMissingError) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: err.message, cause: err });
    }
    throw err;
  }
}

export const appRouter = router({
  health: router({
    ping: publicProcedure.query(() => ({ pong: true }))
  }),

  settings: router({
    get: publicProcedure.query(({ ctx }) => getSettings(ctx.db)),

    update: publicProcedure.input(updateSettingsInputSchema).mutation(async ({ input, ctx }) => {
      return updateSettings(ctx.db, input);
    })
  }),

  fxRates: router({
    list: publicProcedure.query(({ ctx }) => listFxRates(ctx.db)),

    upsert: publicProcedure.input(upsertFxRateInputSchema).mutation(async ({ input, ctx }) => {
      try {
        return await upsertFxRate(ctx.db, input);
      } catch (err) {
        throw new TRPCError({ code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) });
      }
    }),

    delete: publicProcedure.input(deleteFxRateInputSchema).mutation(async ({ input, ctx }) => {
      const deleted = await deleteFxRate(ctx.db, input.id);
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: `FX rate ${input.id} not found` });
      return deleted;
    })
  }),

  accounts: router({
    list: publicProcedure.query(({ ctx }) => listAccounts(ctx.db)),

    create: publicProcedure.input(createAccountInputSchema).mutation(({ input, ctx }) => createAccount(ctx.db, input)),

    update: publicProcedure.input(updateAccountInputSchema).mutation(({ input, ctx }) => updateAccount(ctx.db, input)),

    delete: publicProcedure
      .input(deleteAccountInputSchema)
      .mutation(({ input, ctx }) => deleteAccount(ctx.db, input.id)),

    addBenefit: publicProcedure
      .input(createCardBenefitInputSchema)
      .mutation(({ input, ctx }) => addCardBenefit(ctx.db, input)),

    updateBenefit: publicProcedure
      .input(updateCardBenefitInputSchema)
      .mutation(({ input, ctx }) => updateCardBenefit(ctx.db, input)),

    deleteBenefit: publicProcedure
      .input(deleteCardBenefitInputSchema)
      .mutation(({ input, ctx }) => deleteCardBenefit(ctx.db, input.id))
  }),

  cardBenefits: router({
    list: publicProcedure.query(({ ctx }) => listCardBenefits(ctx.db)),

    upsert: publicProcedure
      .input(upsertCardBenefitInputSchema)
      .mutation(({ input, ctx }) => upsertCardBenefit(ctx.db, input))
  }),

  categories: router({
    list: publicProcedure.query(({ ctx }) => listCategories(ctx.db)),

    create: publicProcedure
      .input(createCategoryInputSchema)
      .mutation(({ input, ctx }) => createCategory(ctx.db, input)),

    update: publicProcedure
      .input(updateCategoryInputSchema)
      .mutation(({ input, ctx }) => updateCategory(ctx.db, input)),

    delete: publicProcedure
      .input(deleteCategoryInputSchema)
      .mutation(({ input, ctx }) => deleteCategory(ctx.db, input.id))
  }),

  tags: router({
    list: publicProcedure.query(({ ctx }) => listTags(ctx.db)),

    create: publicProcedure.input(createTagInputSchema).mutation(({ input, ctx }) => createTag(ctx.db, input)),

    delete: publicProcedure.input(deleteTagInputSchema).mutation(({ input, ctx }) => deleteTag(ctx.db, input.id)),

    assignToTransactions: publicProcedure
      .input(assignTagInputSchema)
      .mutation(({ input, ctx }) => assignTag(ctx.db, input)),

    removeFromTransactions: publicProcedure
      .input(removeTagInputSchema)
      .mutation(({ input, ctx }) => removeTag(ctx.db, input)),

    getReport: publicProcedure
      .input(tagGetReportInputSchema)
      .query(({ input, ctx }) => withFxErrorMapped(() => getTagReport(ctx.db, input.tagId))),

    getReportByName: publicProcedure.input(tagGetReportByNameInputSchema).query(async ({ input, ctx }) => {
      const tag = await findTagByName(ctx.db, input.name);
      if (!tag) {
        throw new TRPCError({ code: "NOT_FOUND", message: `No tag matches "${input.name}"` });
      }
      return withFxErrorMapped(() => buildTagReport(ctx.db, tag));
    })
  }),

  transactions: router({
    list: publicProcedure.input(transactionListInputSchema).query(({ input, ctx }) => {
      return listTransactionsWithTags(ctx.db, input);
    }),

    grouped: publicProcedure
      .input(transactionGroupedInputSchema)
      .query(({ input, ctx }): Promise<GroupedTransactionsResult> => {
        return withFxErrorMapped(() => groupedTransactions(ctx.db, input));
      }),

    categorize: publicProcedure.input(categorizeInputSchema).mutation(async ({ input, ctx }) => {
      const startMs = Date.now();
      const event: Record<string, unknown> = {
        procedure: "transactions.categorize",
        count: input.ids.length,
        categoryId: input.categoryId
      };
      try {
        const result = await categorizeTransactions(ctx.db, input);
        event.outcome = "success";
        return result;
      } catch (err) {
        event.outcome = "error";
        event.error = {
          message: err instanceof Error ? err.message : String(err),
          name: err instanceof Error ? err.name : "UnknownError"
        };
        throw err;
      } finally {
        event.durationMs = Date.now() - startMs;
        logger.info(event);
      }
    }),

    getMapping: publicProcedure
      .input(z.object({ fingerprint: z.string() }))
      .query(({ input, ctx }) => getColumnMapping(ctx.db, input.fingerprint)),

    upload: publicProcedure
      .input(
        z.object({
          transactions: z.array(transactionInputSchema),
          sourceFile: z.string(),
          mapping: insertColumnMappingSchema,
          accountId: z.string(),
          // Sent when a single-Amount-column upload had to ask how this bank
          // signs amounts; remembered on the account so later uploads don't ask.
          positiveAmountType: transactionTypeSchema.optional()
        })
      )
      .mutation(async ({ input, ctx }) => {
        const startMs = Date.now();
        const event: Record<string, unknown> = {
          procedure: "transactions.upload",
          sourceFile: input.sourceFile,
          submittedCount: input.transactions.length,
          fingerprint: input.mapping.fileFingerprint
        };

        try {
          const { inserted, duplicates } = await ingestUpload(ctx.db, {
            transactions: input.transactions,
            mapping: input.mapping,
            accountId: input.accountId,
            positiveAmountType: input.positiveAmountType
          });
          event.duplicates = duplicates;
          event.newCount = inserted;
          event.outcome = "success";
          return { inserted, duplicates, total: input.transactions.length };
        } catch (err) {
          event.outcome = "error";
          event.error = {
            message: err instanceof Error ? err.message : String(err),
            name: err instanceof Error ? err.name : "UnknownError",
            cause: err instanceof Error && err.cause ? String(err.cause) : undefined
          };
          throw err;
        } finally {
          event.durationMs = Date.now() - startMs;
          logger.info(event);
        }
      })
  }),

  pnl: router({
    getReport: publicProcedure.input(pnlGetReportInputSchema).query(({ input, ctx }) => {
      return withFxErrorMapped(() => computePnlReport(ctx.db, input.year));
    }),

    getKpis: publicProcedure.input(pnlGetKpisInputSchema).query(({ input, ctx }): Promise<KpiSummary> => {
      return withFxErrorMapped(() => computeKpiSummary(ctx.db, input.month));
    }),

    getMonth: publicProcedure.input(pnlGetMonthInputSchema).query(async ({ input, ctx }) => {
      const { pnl } = await withFxErrorMapped(() => computeMonthlyPnl(ctx.db, input.month));
      return pnl;
    })
  })
});

export type AppRouter = typeof appRouter;
