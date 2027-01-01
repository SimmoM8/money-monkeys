/** Shared domain primitives. Monetary values are integer öre. */
export const CURRENCY = "SEK" as const;
export type Currency = typeof CURRENCY;
export type TransactionDirection = "income" | "expense";
export type AmountOre = number;

export type { Bill, BillInsert, BillUpdate, BillRecurrence, BillStatus, Transaction, TransactionInsert, TransactionUpdate, DateOnly, Timestamp, Database } from "./database";
export { createSupabaseClient, processLock } from "./supabase";
export type { MoneyMonkeysClient, SupabaseOptions, Session, User } from "./supabase";

export { parseSek, parseNonNegativeSek, formatSek, sekInput, checkedAdd } from "./money";
export { daysInMonth, isDateOnly, requireDate, monthBounds, swedenToday, addDays, occurrenceInMonth, shiftMonth } from "./dates";
export { occurrenceDates, buildOccurrences, compareOccurrences, dueLabel, upcomingOccurrences, paymentForOccurrence } from "./bills";
export type { BillOccurrence } from "./bills";
export { transactionsForMonth, monthlySummary } from "./cash-flow";
export { createFinanceRepository } from "./finance-repository";
export type { FinanceRepository, FinanceSnapshot } from "./finance-repository";

export { buildOverview, lastSixMonths } from "./overview";
export type { FinanceOverview, MonthlyCashFlow } from "./overview";
export { linkedPaymentLimit, validatePaymentEdit } from "./payment-edit";

export type { Category, CategoryKind, CategoryInsert, CategoryUpdate, Subscription, SubscriptionInsert, SubscriptionUpdate, BillingCycle, SubscriptionStatus, Debt, DebtInsert, DebtUpdate, DebtKind, DebtStatus, DebtNextState, DebtPaymentKind, DebtPayment, DebtItem } from "./database";
export { CATALOG_FIELDS, catalogDraft, parseCatalog, parseBalance, categoryKey, categoryLabel, subscriptionTotals, payoffMonths, debtTotals, debtDueDate, categoryTotals } from "./catalog";
export type { CatalogSection, CatalogRow, CatalogDraft, CatalogWrite, CatalogSnapshot, CatalogField } from "./catalog";

export type { IncomeSource, IncomeSourceInsert, IncomeSourceUpdate, IncomeOccurrenceOverride, InvoicePeriodResolution, ForecastMonthlyPlan, ForecastMonthlySnapshot, SavingsGoal, SavingsGoalKind, SavingsGoalStatus, WantedDatePrecision, MonthlyBudget, BudgetCategoryTarget } from "./database";
export { buildForecast, requireForecastMonths, DEFAULT_FORECAST_MONTHS, MAX_FORECAST_MONTHS } from "./forecast";
export type { ForecastInput, ForecastItem, ForecastMonth } from "./forecast";

export type { CurrentBalance, CurrentBalanceInsert, CurrentBalanceUpdate } from "./database";
export { DEFAULT_DUE_DAYS, MAX_DUE_DAYS, parseCurrentBalance, balanceInput, requireDueDays, nextPayday, dueThrough, buildDue, buildSafeToSpend, dueItemData } from "./payday";
export type { PaydayInput, DueItem, DueSummary, SafeToSpend } from "./payday";

export type { Json, Metadata, BankConnection, BankAccount, CategorisationRule, Tag, EntityType, EntityTag, FinanceNote, Budget, Goal, Plan } from "./database";
export * from "./bank";
export * from "./data-access";
export { createBankRepository } from "./bank-repository";
export type { BankChoice } from "./bank-repository";

export { requireBankConsentUrl, filterSwedishBanks } from "./bank-consent";
export { bankConsentErrorMessage } from "./bank-errors";

export * from "./reconciliation";
export type { TransactionLink, ReviewItem } from "./database";
export { createReconciliationRepository } from "./reconciliation-repository";

export { connectionPresentation, addableBanks, bankMark, personalAuthMethod, normalizeIban, consentTarget, matchingAccounts, sameAccount, selectSyncConnections } from "./bank-lifecycle";

export { filterTransactions, prioritiseReviews, TRANSACTION_FILTERS, type TransactionFilter } from "./workspace-view";

export * from "./source-documents";
export { createDocumentRepository } from "./document-repository";

export * from "./obligations";
export { createObligationRepository, loadObligationAccounting, type ObligationAccountingSnapshot } from "./obligation-repository";

export * from "./planning";

export * from "./assumptions";

export { suggestTransfers } from "./reconciliation";
export type { SpendJudgement, TransferDecision } from "./database";

export * from "./redesign-model";

export * from "./debt-schedule";

export * from "./debt-ledger";

export * from "./debt-upcoming";

export * from "./forecast-12m";

export * from "./savings-budget";
