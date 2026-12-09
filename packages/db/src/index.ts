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
  getSpendingByCategory,
  getTopMerchants,
  groupedTransactions,
  listTransactions,
  listTransactionsWithTags,
  searchTransactions
} from "./transactions";
export type { TransactionListQuery } from "./transactions";
export { buildTagReport, findTagByName, getTagReportByName, listTagNames } from "./tags";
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
export { insertTransactions } from "./ingest";
export type { InsertTransactionsResult } from "./ingest";
