export { openPnlDb } from "./lib/client";
export type { PnlDb } from "./lib/client";
export { ConflictError, InvalidInputError, NotFoundError } from "./lib/errors";
export { FxRateMissingError, loadFxContext } from "./lib/fx";
export type { FxContext } from "./lib/fx";
export { fetchMerchantCells, fetchRollup } from "./lib/rollup";
export type { MerchantRollup, Rollup, RollupFilter } from "./lib/rollup";
export { computeKpiSummary, computeMonthlyPnl, computePnlReport } from "./lib/pnl";
export { getBudgetVariance, getCashflowTrend, getCategoryList, getFinancialHealthSnapshot } from "./lib/advisor-tools";
export { analyzeCardOptimization } from "./lib/card-optimization";
export {
  categorizeTransactions,
  getSpendingByCategory,
  getTopMerchants,
  groupedTransactions,
  listTransactions,
  listTransactionsWithTags,
  searchTransactions
} from "./lib/transactions";
export type { TransactionListQuery } from "./lib/transactions";
export {
  assignTag,
  createTag,
  deleteTag,
  getTagReport,
  getTagReportByName,
  TagNotMatchedError,
  listTagNames,
  listTags,
  removeTag
} from "./lib/tags";
export { getSettings, updateSettings } from "./lib/settings";
export {
  CategoryNameTakenError,
  CategoryNotFoundError,
  countCategories,
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory
} from "./lib/categories";
export { deleteFxRate, listFxRates, upsertFxRate } from "./lib/fx-rates";
export { getColumnMapping } from "./lib/column-mappings";
export { ingestUpload } from "./lib/ingest";
export type { IngestUploadInput, InsertTransactionsResult } from "./lib/ingest";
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
} from "./lib/accounts";
