import { integer, primaryKey, real, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(), // UUID
  name: text("name").notNull(),
  institution: text("institution").notNull(),
  type: text("type", { enum: ["CHECKING", "SAVINGS", "CREDIT"] }).notNull(),
  currency: text("currency").notNull().default("MXN"), // ISO 4217; every transaction inherits it (ADR-0003)
  last4: text("last4"),
  color: text("color").notNull().default("#3b82f6"),
  // How this bank's single-Amount-column statements report direction: the Type
  // a positive amount gets (negatives get the opposite). Null until the first
  // such upload for the account asks the user.
  positiveAmountType: text("positive_amount_type", { enum: ["DEBIT", "CREDIT"] }),
  createdAt: text("created_at")
    .$defaultFn(() => new Date().toISOString())
    .notNull()
});

export const cardBenefits = sqliteTable(
  "card_benefits",
  {
    id: text("id").primaryKey(), // UUID
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    categoryGroup: text("category_group", { enum: ["INCOME", "FIXED", "VARIABLE", "IGNORED"] }).notNull(),
    rewardType: text("reward_type", { enum: ["CASHBACK", "POINTS"] }).notNull(),
    rewardRate: real("reward_rate").notNull(), // stored as decimal: 0.03 = 3%, 3.0 = 3x points
    notes: text("notes"),
    createdAt: text("created_at")
      .$defaultFn(() => new Date().toISOString())
      .notNull()
  },
  (table) => [unique("card_benefits_account_category_unq").on(table.accountId, table.categoryGroup)]
);

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  groupType: text("group_type", { enum: ["INCOME", "FIXED", "VARIABLE", "IGNORED"] }).notNull(),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  color: text("color"),
  sortOrder: integer("sort_order").notNull().default(0)
});

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(), // opaque UUID; identity is the natural key below (ADR-0005)
    date: text("date").notNull(), // YYYY-MM-DD
    description: text("description").notNull(),
    // Positive integer minor units in the account's currency (ADR-0001).
    // Direction is NOT encoded here — the category's groupType decides it (ADR-0002).
    amountCents: integer("amount_cents").notNull(),
    // Bank-reported direction, kept as provenance only; unreliable across
    // statement formats and never used to decide P&L direction (ADR-0002).
    type: text("type", { enum: ["DEBIT", "CREDIT"] }).notNull(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    // 1-based position among identical rows (date, description, cents) of one
    // Statement, so equal charges on one day are separate Transactions (ADR-0005).
    occurrence: integer("occurrence").notNull().default(1),
    sourceFile: text("source_file"),
    rawRow: text("raw_row"), // JSON text
    createdAt: text("created_at")
      .$defaultFn(() => new Date().toISOString())
      .notNull()
  },
  // A Transaction's identity (ADR-0005): ingest skips rows that collide with it.
  (table) => [
    unique("transactions_natural_key_unq").on(
      table.accountId,
      table.date,
      table.description,
      table.amountCents,
      table.occurrence
    )
  ]
);

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(), // nanoid
  name: text("name").notNull().unique(), // e.g. "New York 2026"
  color: text("color").notNull(), // hex string, e.g. "#3B82F6"
  createdAt: text("created_at")
    .$defaultFn(() => new Date().toISOString())
    .notNull()
});

export const transactionTags = sqliteTable(
  "transaction_tags",
  {
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" })
  },
  (table) => [primaryKey({ columns: [table.transactionId, table.tagId] })]
);

// Single-row table (id = 1). Holds the user-chosen reporting currency (ADR-0003).
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  baseCurrency: text("base_currency").notNull().default("MXN")
});

// Manual monthly conversion rates, keyed by currency pair so stored rates
// survive a base-currency switch (ADR-0003). rate = base units per 1 unit of currency.
export const fxRates = sqliteTable(
  "fx_rates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    month: text("month").notNull(), // YYYY-MM
    baseCurrency: text("base_currency").notNull(),
    currency: text("currency").notNull(),
    rate: real("rate").notNull()
  },
  (table) => [unique("fx_rates_month_pair_unq").on(table.month, table.baseCurrency, table.currency)]
);

export const columnMappings = sqliteTable("column_mappings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fileFingerprint: text("file_fingerprint").notNull().unique(),
  dateCol: text("date_col").notNull(),
  descriptionCol: text("description_col").notNull(),
  amountCol: text("amount_col"),
  debitCol: text("debit_col"),
  creditCol: text("credit_col")
});

// ---------------------------------------------------------------------------
// Zod schemas (derived from Drizzle)
// ---------------------------------------------------------------------------

export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code");

export const transactionTypeSchema = z.enum(["DEBIT", "CREDIT"]);
export type TransactionType = z.infer<typeof transactionTypeSchema>;

export const insertAccountSchema = createInsertSchema(accounts);
export const selectAccountSchema = createSelectSchema(accounts);

export const createAccountInputSchema = z.object({
  name: z.string().trim().min(1, "Name required"),
  institution: z.string().trim().min(1, "Institution required"),
  type: z.enum(["CHECKING", "SAVINGS", "CREDIT"]),
  currency: currencyCodeSchema.default("MXN"),
  last4: z
    .string()
    .regex(/^\d{4}$/, "Must be 4 digits")
    .nullable()
    .optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be #RRGGBB hex")
    .default("#3b82f6")
});

export const updateAccountInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).optional(),
  institution: z.string().trim().min(1).optional(),
  type: z.enum(["CHECKING", "SAVINGS", "CREDIT"]).optional(),
  currency: currencyCodeSchema.optional(),
  last4: z
    .string()
    .regex(/^\d{4}$/)
    .nullable()
    .optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  positiveAmountType: transactionTypeSchema.nullable().optional()
});

export const deleteAccountInputSchema = z.object({ id: z.string().min(1) });

export const insertCardBenefitSchema = createInsertSchema(cardBenefits);
export const selectCardBenefitSchema = createSelectSchema(cardBenefits);

export const createCardBenefitInputSchema = z.object({
  accountId: z.string().min(1),
  categoryGroup: z.enum(["INCOME", "FIXED", "VARIABLE", "IGNORED"]),
  rewardType: z.enum(["CASHBACK", "POINTS"]),
  rewardRate: z.number().min(0), // 0.03 = 3% cashback, 3.0 = 3x points
  notes: z.string().trim().nullable().optional()
});

export const upsertCardBenefitInputSchema = z.object({
  accountId: z.string().min(1),
  categoryGroup: z.enum(["INCOME", "FIXED", "VARIABLE", "IGNORED"]),
  rewardType: z.enum(["CASHBACK", "POINTS"]),
  rewardRate: z.number().min(0),
  notes: z.string().trim().nullable().optional()
});

export const updateCardBenefitInputSchema = z.object({
  id: z.string().min(1),
  categoryGroup: z.enum(["INCOME", "FIXED", "VARIABLE", "IGNORED"]).optional(),
  rewardType: z.enum(["CASHBACK", "POINTS"]).optional(),
  rewardRate: z.number().min(0).optional(),
  notes: z.string().trim().nullable().optional()
});

export const deleteCardBenefitInputSchema = z.object({ id: z.string().min(1) });

export const insertCategorySchema = createInsertSchema(categories);
export const selectCategorySchema = createSelectSchema(categories);

export const insertTransactionSchema = createInsertSchema(transactions);
export const selectTransactionSchema = createSelectSchema(transactions);

export const updateSettingsInputSchema = z.object({
  baseCurrency: currencyCodeSchema
});

export const upsertFxRateInputSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM"),
  currency: currencyCodeSchema,
  rate: z.number().positive("Rate must be positive")
});

export const deleteFxRateInputSchema = z.object({ id: z.number().int() });

// A Statement's column mapping: which header holds each field. Single-Amount
// Statements need a Sign Convention; Debit/Credit Statements never do. The
// storage table keeps nullable columns; only @pnl/db converts to and from it.
const mappedColumnSchema = z.string().min(1);
export const columnMappingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("amount"),
    date: mappedColumnSchema,
    description: mappedColumnSchema,
    amount: mappedColumnSchema
  }),
  z.object({
    kind: z.literal("debit-credit"),
    date: mappedColumnSchema,
    description: mappedColumnSchema,
    debit: mappedColumnSchema,
    credit: mappedColumnSchema
  })
]);
export type ColumnMapping = z.infer<typeof columnMappingSchema>;

/** A Statement's header row; the server fingerprints it to find a saved column mapping. */
export const statementHeadersSchema = z.array(z.string());

// One Statement upload. The browser only reads the file; the server reads its
// rows into Transactions (`@pnl/statement`) and decides identity (ADR-0005).
export const transactionUploadInputSchema = z.object({
  accountId: z.string().min(1),
  fileName: z.string(),
  headers: statementHeadersSchema,
  /** Data rows in file order, header → cell text; row 1 is the first row under the header. */
  rows: z.array(z.record(z.string(), z.string())),
  mapping: columnMappingSchema,
  // Sent when a single-Amount upload had to ask what a positive amount means;
  // the Account's stored Sign Convention always wins over it.
  signConvention: transactionTypeSchema.optional()
});

export const insertTagSchema = createInsertSchema(tags);
export const selectTagSchema = createSelectSchema(tags);

export const insertTransactionTagSchema = createInsertSchema(transactionTags);
export const selectTransactionTagSchema = createSelectSchema(transactionTags);

export const createTagInputSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty").max(64, "Name too long"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be #RRGGBB hex")
});

export const deleteTagInputSchema = z.object({ id: z.string().min(1) });

export const assignTagInputSchema = z.object({
  tagId: z.string().min(1),
  transactionIds: z.array(z.string().min(1)).min(1).max(500)
});

export const removeTagInputSchema = z.object({
  tagId: z.string().min(1),
  transactionIds: z.array(z.string().min(1)).min(1).max(500)
});

export const tagGetReportInputSchema = z.object({ tagId: z.string().min(1) });

export const tagGetReportByNameInputSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty")
});

// ---------------------------------------------------------------------------
// tRPC input schemas (shared with frontend form validation)
// ---------------------------------------------------------------------------

export const monthFilterSchema = z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM");

export const transactionFilterSchema = z.object({
  month: monthFilterSchema.optional(),
  categoryId: z.number().int().optional(),
  uncategorized: z.boolean().optional(),
  tagId: z.string().optional()
});

export const transactionListInputSchema = transactionFilterSchema.extend({
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0)
});

export const transactionGroupedInputSchema = transactionFilterSchema.optional();

// MCP tool input schemas (LAG-15) — capped at 200 rows per tool invocation.
export const mcpGetTransactionsInputSchema = transactionFilterSchema.extend({
  limit: z.number().int().min(1).max(200).default(50)
});

export const mcpSpendingByCategoryInputSchema = z.object({
  month: monthFilterSchema
});

export const mcpTopMerchantsInputSchema = z.object({
  month: monthFilterSchema.optional(),
  limit: z.number().int().min(1).max(200).default(10)
});

export const mcpSearchTransactionsInputSchema = z.object({
  query: z.string().min(1),
  month: monthFilterSchema.optional(),
  limit: z.number().int().min(1).max(200).default(50)
});

// LAG-16 advisor tool input schemas.
export const mcpBudgetVarianceInputSchema = z.object({
  month: monthFilterSchema
});

export const mcpCashflowTrendInputSchema = z.object({
  months: z.number().int().min(1).max(24).default(6)
});

// LAG-33 card optimization input schema.
export const mcpAnalyzeCardOptimizationInputSchema = z.object({
  startMonth: monthFilterSchema,
  endMonth: monthFilterSchema
});

export const categorizeInputSchema = z.object({
  ids: z.array(z.string()).min(1).max(500),
  categoryId: z.number().int().nullable()
});

const categoryNameSchema = z.string().trim().min(1, "Name cannot be empty").max(64, "Name too long");
const categoryColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be #RRGGBB hex");
const categoryGroupSchema = z.enum(["INCOME", "FIXED", "VARIABLE", "IGNORED"]);

export const createCategoryInputSchema = z.object({
  name: categoryNameSchema,
  groupType: categoryGroupSchema,
  color: categoryColorSchema.nullable().optional()
});

export const updateCategoryInputSchema = z.object({
  id: z.number().int(),
  name: categoryNameSchema.optional(),
  groupType: categoryGroupSchema.optional(),
  color: categoryColorSchema.nullable().optional(),
  sortOrder: z.number().int().optional()
});

export const deleteCategoryInputSchema = z.object({ id: z.number().int() });

export type CreateCategoryInput = z.infer<typeof createCategoryInputSchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategoryInputSchema>;
// Inputs to the `@pnl/db` write functions. `z.input` so optional fields with
// schema defaults stay optional for direct (non-tRPC) callers.
export type CreateAccountInput = z.input<typeof createAccountInputSchema>;
export type UpdateAccountInput = z.input<typeof updateAccountInputSchema>;
export type CreateCardBenefitInput = z.input<typeof createCardBenefitInputSchema>;
export type UpdateCardBenefitInput = z.input<typeof updateCardBenefitInputSchema>;
export type CreateTagInput = z.input<typeof createTagInputSchema>;
export type TagLinkInput = z.input<typeof assignTagInputSchema>;
export type CategorizeInput = z.input<typeof categorizeInputSchema>;

export const pnlGetReportInputSchema = z.object({
  year: z.number().int().min(2000).max(2100)
});

export const pnlGetMonthInputSchema = z.object({
  month: monthFilterSchema
});

export const pnlGetKpisInputSchema = z.object({
  month: monthFilterSchema
});

// ---------------------------------------------------------------------------
// TypeScript types (inferred from Drizzle)
// ---------------------------------------------------------------------------

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

export type CardBenefit = typeof cardBenefits.$inferSelect;
export type NewCardBenefit = typeof cardBenefits.$inferInsert;

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

/** The Group deciding P&L direction (ADR-0002), derived from the schema enum. */
export type CategoryGroup = Category["groupType"];

export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;

export type Settings = typeof settings.$inferSelect;
export type FxRate = typeof fxRates.$inferSelect;
export type NewFxRate = typeof fxRates.$inferInsert;

export type Tag = typeof tags.$inferSelect;
export type NewTag = typeof tags.$inferInsert;

export type TransactionTag = typeof transactionTags.$inferSelect;
export type NewTransactionTag = typeof transactionTags.$inferInsert;
