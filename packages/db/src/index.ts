export { batchChunked, chunks } from "./batch";
export { openPnlDb } from "./client";
export type { PnlDb } from "./client";
export { ConflictError, NotFoundError } from "./errors";
export { FxRateMissingError, loadFxContext } from "./fx";
export type { FxContext } from "./fx";
export { fetchMerchantCells, fetchRollup } from "./rollup";
export type { MerchantRollup, Rollup, RollupFilter } from "./rollup";
export { computeKpiSummary, computeMonthlyPnl, computePnlReport } from "./pnl";
export { getBudgetVariance, getCashflowTrend, getCategoryList, getFinancialHealthSnapshot } from "./advisor-tools";
export { analyzeCardOptimization } from "./card-optimization";
export {
  categorizeTransactions,
  getSpendingByCategory,
  getTopMerchants,
  groupedTransactions,
  listTransactions,
  listTransactionsWithTags,
  searchTransactions
} from "./transactions";
export type { TransactionListQuery } from "./transactions";
export {
  assignTag,
  buildTagReport,
  createTag,
  deleteTag,
  findTagByName,
  getTagReport,
  getTagReportByName,
  listTagNames,
  listTags,
  removeTag
} from "./tags";
export { getSettings, updateSettings } from "./settings";
export {
  CategoryNameTakenError,
  CategoryNotFoundError,
  countCategories,
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory
} from "./categories";
export { deleteFxRate, listFxRates, upsertFxRate } from "./fx-rates";
export { getColumnMapping, ingestUpload } from "./ingest";
export type { IngestUploadInput, InsertTransactionsResult } from "./ingest";
export {
  addCardBenefit,
  createAccount,
  deleteAccount,
  deleteCardBenefit,
  listAccounts,
  listCardBenefits,
  updateAccount,
  updateCardBenefit,
  upsertCardBenefit
} from "./accounts";
