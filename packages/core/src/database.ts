import type { ForecastAssumption, AccountantChange } from "./assumptions";
import type { Obligation, ObligationSource, ObligationLine, ObligationSettlement, ObligationRevision } from "./obligations";
import type { AmountOre, TransactionDirection } from "./index";
import type { AccountingRole, LinkKind, LinkStatus } from "./reconciliation";
import type { SourceDocument } from "./source-documents";

export type BillRecurrence = "none" | "monthly";
export type BillStatus = "pending" | "paid" | "cancelled";

/** SQL date (YYYY-MM-DD) and timestamptz values returned as strings. */
export type DateOnly = string;
export type Timestamp = string;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Metadata = { [key: string]: Json };

type OwnedRecord = {
  metadata?: Metadata | null;
  id: string;
  user_id: string;
  category: string;
  notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type Bill = OwnedRecord & {
  title: string;
  amount_ore: AmountOre;
  due_date: DateOnly;
  recurrence: BillRecurrence;
  status: BillStatus;
};

export type Transaction = OwnedRecord & {
  description: string;
  amount_ore: AmountOre;
  direction: TransactionDirection;
  transaction_date: DateOnly;
  bill_id: string | null;
  occurrence_date: DateOnly | null;
  bank_account_id?: string | null;
  external_id?: string | null;
  booking_status?: "BOOK" | "PDNG" | null;
  counterparty?: string | null;
  raw_description?: string | null;
  category_source?: "rule" | "grok" | "user" | null;
  economic_excluded_ore?:number; economic_exclusion_kind?:import("./reconciliation").SpendExclusionKind|null; economic_judgement?:boolean; economic_obligation_id?:string|null;
  needs_review?: boolean;
  accounting_role?: AccountingRole | null;
  accounting_role_source?: "auto" | "grok" | "user" | null;
  reconciliation_pending?: boolean;
  reconciliation_link_id?: string | null;
  liability_account_id?: string | null;
  liability_delta_ore?: number;
};

type EconomicProjection="economic_excluded_ore"|"economic_exclusion_kind"|"economic_judgement"|"economic_obligation_id";
type DefaultedFields = keyof OwnedRecord;
export type BillInsert = Omit<Bill, DefaultedFields | "recurrence" | "status"> &
  Partial<Pick<Bill, DefaultedFields | "recurrence" | "status">>;
export type TransactionInsert = Omit<Transaction, DefaultedFields | EconomicProjection | "bill_id" | "occurrence_date"> &
  Partial<Pick<Transaction, DefaultedFields | "bill_id" | "occurrence_date">>;
export type BillUpdate = Partial<Omit<Bill, "id" | "user_id" | "created_at" | "updated_at">>;
export type TransactionUpdate = Partial<Omit<Transaction, EconomicProjection | "id" | "user_id" | "created_at" | "updated_at">>;

export type CategoryKind = "income" | "expense" | "both";
export type BillingCycle = "monthly" | "yearly";
export type SubscriptionStatus = "active" | "cancelled";
type CatalogOwned = Pick<OwnedRecord, "id" | "user_id" | "created_at" | "updated_at" | "metadata">;
export type Category = CatalogOwned & { key: string; name: string; kind: CategoryKind };
export type Subscription = CatalogOwned & {
  name: string; amount_ore: AmountOre; billing_cycle: BillingCycle; next_renewal: DateOnly;
  category: string; status: SubscriptionStatus;
};
export type Debt = CatalogOwned & {
  creditor: string; original_amount_ore: AmountOre; remaining_balance_ore: AmountOre;
  instalment_amount_ore: AmountOre | null; due_day: number | null; notes: string | null;
  label?: string | null; case_ref?: string | null; evidence_ref?: string | null;
  kind?: DebtKind | null; status?: DebtStatus;
  remaining_principal_ore?: AmountOre | null; remaining_fees_ore?: AmountOre | null; remaining_interest_ore?: AmountOre | null;
  plan_instalments_total?: number | null; plan_frequency?: "monthly" | null; interest_rate_bps?: number | null;
  next_payment_state?: DebtNextState | null; next_payment_date?: string | null; next_payment_ore?: AmountOre | null;
  notice_expected_by?: string | null; workspace_ref?: string | null;
};
export type DebtKind = "collector_case" | "instalment_plan" | "loan" | "family" | "other";
export type DebtStatus = "active" | "in_plan" | "with_collector" | "disputed" | "settled" | "needs_review";
export type DebtNextState = "scheduled" | "awaiting_notice" | "none_due";
export type DebtPaymentKind = "instalment" | "partial" | "final" | "fee" | "other";
export type DebtPayment = Omit<CatalogOwned,"metadata"> & {
  debt_id:string; transaction_id:string|null; paid_on:string; amount_ore:AmountOre;
  applied_principal_ore:AmountOre|null; applied_fees_ore:AmountOre|null; applied_interest_ore:AmountOre|null;
  kind:DebtPaymentKind; note:string; created_by:"grok"|"user"; author_label?:string|null;
};
export type DebtItem = Omit<CatalogOwned,"metadata"> & {
  debt_id:string; kind:"invoice"|"collection_fee"|"interest"|"reminder_fee"|"other"; label:string;
  invoice_ref:string|null; amount_ore:AmountOre; due_date:string|null; bill_id:string|null; obligation_id:string|null;
  note:string|null; author_label?:string|null;
};
export type IncomeSource = CatalogOwned & { name: string; amount_ore: AmountOre; pay_day: number; category: string; active: boolean; frequency?: "monthly" | "once"; expected_date?: string | null; uncertain?: boolean; max_amount_ore?: AmountOre | null; first_payment_on?: string | null };
export type IncomeOccurrenceOverride = Omit<CatalogOwned,"metadata"> & {
  income_source_id:string; occurrence_month:string; occurrence_date:string|null;
  amount_ore:AmountOre|null; max_amount_ore:AmountOre|null; uncertain:boolean; skip:boolean;
  note:string|null; rationale:string; created_by:"grok"|"user"; author_label?:string|null;
};
export type InvoicePeriodResolution = Omit<CatalogOwned,"metadata"> & {
  period_start:string; period_end:string; resolution:"no_invoice"; rationale:string;
  evidence_note:string|null; created_by:"grok"|"user"; author_label?:string|null;
};
export type ForecastMonthlyPlan = Omit<CatalogOwned,"metadata"> & {
  year_month:string; expected_in_ore:AmountOre; expected_out_ore:AmountOre;
  breakdown:Metadata|null; note:string|null; rationale:string; created_by:"grok"|"user"; author_label?:string|null;
};
export type ForecastMonthlySnapshot = Omit<CatalogOwned,"metadata"> & {
  year_month:string; expected_in_ore:AmountOre; expected_out_ore:AmountOre; expected_net_ore:AmountOre;
  expected_start_balance_ore:AmountOre|null; expected_end_balance_ore:AmountOre|null;
  locked_at:Timestamp; note:string|null; rationale:string; created_by:"grok"|"user"; author_label?:string|null;
};
export type SavingsGoalKind = "goal"|"mission"|"wishlist";
export type SavingsGoalStatus = "active"|"paused"|"completed"|"archived";
export type WantedDatePrecision = "day"|"week"|"month";
export type SavingsGoal = Omit<CatalogOwned,"metadata"> & {
  name:string; kind:SavingsGoalKind; status:SavingsGoalStatus; target_ore:AmountOre; saved_ore:AmountOre;
  priority:number; target_date:DateOnly|null; wanted_date?:string|null; wanted_precision?:WantedDatePrecision;
  monthly_share_ore?:AmountOre|null; note:string|null; rationale:string|null; created_by:"grok"|"user"; author_label?:string|null;
};
export type MonthlyBudget = Omit<CatalogOwned,"metadata"> & {
  year_month:string; income_ore:AmountOre; rent_ore?:AmountOre; fixed_bills_ore:AmountOre; debt_repayments_ore:AmountOre;
  family_repayments_ore?:AmountOre; planned_savings_ore:AmountOre; everyday_budget_ore:AmountOre; note:string|null; rationale:string;
  created_by:"grok"|"user"; author_label?:string|null;
};
export type BudgetCategoryTarget = Omit<CatalogOwned,"metadata"> & {
  year_month:string; category_key:string; target_ore:AmountOre; note:string|null; rationale:string;
  created_by:"grok"|"user"; author_label?:string|null;
};
type CatalogInsert<T extends CatalogOwned> = Omit<T, keyof CatalogOwned> & Partial<CatalogOwned>;
type CatalogUpdate<T extends CatalogOwned> = Partial<Omit<T, keyof CatalogOwned>>;
export type IncomeSourceInsert = CatalogInsert<IncomeSource>;
export type IncomeSourceUpdate = CatalogUpdate<IncomeSource>;
export type CategoryInsert = CatalogInsert<Category>;
export type CategoryUpdate = Pick<Category, "name" | "kind">;
export type SubscriptionInsert = CatalogInsert<Subscription>;
export type SubscriptionUpdate = CatalogUpdate<Subscription>;
export type DebtInsert = CatalogInsert<Debt>;
export type DebtUpdate = CatalogUpdate<Debt>;

type BalanceProvenance = { balance_source?: "manual" | "bank"; bank_balance_at?: Timestamp | null; bank_balance_stale?: boolean };
export type CurrentBalance = BalanceProvenance & { user_id: string; amount_ore: AmountOre; as_of: Timestamp; metadata?: Metadata | null };
export type CurrentBalanceInsert = BalanceProvenance & { user_id?: string; amount_ore: AmountOre; as_of?: Timestamp; metadata?: Metadata | null };
export type CurrentBalanceUpdate = Partial<Pick<CurrentBalance, "amount_ore" | "as_of" | "metadata" | keyof BalanceProvenance>>;

export type BankConnection = Omit<CatalogOwned,"metadata"> & { provider:string; aspsp_name:string; aspsp_country:string; status:string; valid_until:Timestamp; last_synced_at:Timestamp|null; last_error:string|null; disconnected_at?:Timestamp|null; consent_revision?:number };
export type BankAccount = Omit<CatalogOwned,"metadata"> & { connection_id:string; external_uid:string; account_hash:string; name:string; iban_masked:string|null; currency:string; cash_account_type:string|null; active:boolean; include_balance:boolean; last_balance_ore:number|null; balance_at:Timestamp|null; reported_booked_balance_ore?:number|null; booked_balance_at?:Timestamp|null; merged_into_account_id?:string|null; last_transaction_sync_at?:Timestamp|null };
export type CategorisationRule = Omit<CatalogOwned,"metadata"> & { match_pattern:string; category_id:string; priority:number; created_by:"grok"|"user"|"system" };
export type Tag = Omit<CatalogOwned,"metadata"> & { name:string };
export type EntityType = "transactions"|"bills"|"subscriptions"|"debts"|"income_sources";
export type EntityTag = Omit<CatalogOwned,"metadata"> & { tag_id:string; entity_type:EntityType; entity_id:string };
export type FinanceNote = Omit<CatalogOwned,"metadata"> & { entity_type:EntityType|null; entity_id:string|null; body:string; author:"grok"|"user" };
export type Budget = Omit<CatalogOwned,"metadata"> & { category_id:string|null; tag_id:string|null; period:"month"|"week"|"custom"; amount_ore:number; start_date:string|null; end_date:string|null };
export type Goal = Omit<CatalogOwned,"metadata"> & { name:string; target_ore:number; target_date:string|null; progress_source:"manual"|"balance"|"tag"; progress_ore:number; tag_id:string|null; status:"active"|"completed"|"cancelled" };
export type Plan = Omit<CatalogOwned,"metadata"> & { title:string; period:string; body:string; payload:Metadata; author:"grok"|"user"; version:number };
export type TransactionLink = Omit<CatalogOwned,"metadata"> & {kind:LinkKind;source_ids:string[];target_ids:string[];mirror_ids:string[];match_key:string;confidence:number;status:LinkStatus;created_by:"auto"|"grok"|"user";reason:string};
export type ReviewItem = Omit<CatalogOwned,"metadata"> & {item_key:string;type:string;transaction_ids:string[];link_id:string|null;question:string;suggestion:Metadata;blocking:boolean;status:"open"|"resolved"|"dismissed";resolution_notes:string|null;resolved_by:"auto"|"grok"|"user"|null};
type ExtraTable<T extends {id:string;user_id:string;created_at:string;updated_at:string}> = { Row:T; Insert:Omit<T,"id"|"user_id"|"created_at"|"updated_at"> & Partial<Pick<T,"id"|"user_id"|"created_at"|"updated_at">>; Update:Partial<Omit<T,"id"|"user_id"|"created_at"|"updated_at">>; Relationships:[] };

/** Mirrors the v1 through v2.3 source-document migrations. Regenerate/check against Supabase after applying it. */
type DecisionOwned={id:string;user_id:string;created_at:string;updated_at:string;author_label:string;rationale:string};
export type SpendJudgement=DecisionOwned & {transaction_id:string;revision:number;classification:"consumption"|"loan_principal"|"debt_collector"|"klarna_invoice_mirror";excluded_ore:number;obligation_id:string|null};
export type TransferDecision=DecisionOwned & {link_id:string;action:"confirm"|"reject";source_id:string;target_id:string};
export type Database = {
  public: {
    Tables: {
      spend_judgements:{Row:SpendJudgement;Insert:never;Update:never;Relationships:[]};
      transfer_decisions:{Row:TransferDecision;Insert:never;Update:never;Relationships:[]};
      forecast_assumptions: {Row:ForecastAssumption;Insert:never;Update:never;Relationships:[]};
      income_occurrence_overrides: {Row:IncomeOccurrenceOverride;Insert:never;Update:never;Relationships:[]};
      invoice_period_resolutions: {Row:InvoicePeriodResolution;Insert:never;Update:never;Relationships:[]};
      forecast_monthly_plans: {Row:ForecastMonthlyPlan;Insert:never;Update:never;Relationships:[]};
      forecast_monthly_snapshots: {Row:ForecastMonthlySnapshot;Insert:never;Update:never;Relationships:[]};
      savings_goals: {Row:SavingsGoal;Insert:never;Update:never;Relationships:[]};
      monthly_budgets: {Row:MonthlyBudget;Insert:never;Update:never;Relationships:[]};
      budget_category_targets: {Row:BudgetCategoryTarget;Insert:never;Update:never;Relationships:[]};
      accountant_changes: {Row:AccountantChange;Insert:never;Update:never;Relationships:[]};
      obligations: {Row:Obligation;Insert:never;Update:never;Relationships:[]};
      obligation_revisions: {Row:ObligationRevision;Insert:never;Update:never;Relationships:[]};
      obligation_sources: {Row:ObligationSource;Insert:never;Update:never;Relationships:[]};
      obligation_lines: {Row:ObligationLine;Insert:never;Update:never;Relationships:[]};
      obligation_settlements: {Row:ObligationSettlement;Insert:never;Update:never;Relationships:[]};
      source_documents: {Row:SourceDocument; Insert:Omit<SourceDocument,"id"|"user_id"|"created_at"|"updated_at"|"ingested_at"> & {user_id?:string}; Update:never; Relationships:[]};
      transaction_links: ExtraTable<TransactionLink>;
      review_items: ExtraTable<ReviewItem>;
      bank_connections: ExtraTable<BankConnection>;
      bank_accounts: ExtraTable<BankAccount>;
      categorisation_rules: ExtraTable<CategorisationRule>;
      tags: ExtraTable<Tag>;
      entity_tags: ExtraTable<EntityTag>;
      notes: ExtraTable<FinanceNote>;
      budgets: ExtraTable<Budget>;
      goals: ExtraTable<Goal>;
      plans: ExtraTable<Plan>;
      current_balances: { Row: CurrentBalance; Insert: CurrentBalanceInsert; Update: CurrentBalanceUpdate; Relationships: [] };
      income_sources: { Row: IncomeSource; Insert: IncomeSourceInsert; Update: IncomeSourceUpdate;
        Relationships: [{ foreignKeyName: "income_sources_user_id_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }] };
      categories: { Row: Category; Insert: CategoryInsert; Update: CategoryUpdate; Relationships: [] };
      subscriptions: { Row: Subscription; Insert: SubscriptionInsert; Update: SubscriptionUpdate;
        Relationships: [{ foreignKeyName: "subscriptions_user_id_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }] };
      debt_payments: {Row:DebtPayment;Insert:never;Update:never;Relationships:[]};
      debt_items: {Row:DebtItem;Insert:never;Update:never;Relationships:[]};
      debts: { Row: Debt; Insert: DebtInsert; Update: DebtUpdate; Relationships: [] };
      bills: {
        Row: Bill;
        Insert: BillInsert;
        Update: BillUpdate;
        Relationships: [{ foreignKeyName: "bills_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }];
      };
      transactions: {
        Row: Transaction;
        Insert: TransactionInsert;
        Update: TransactionUpdate;
        Relationships: [{
          foreignKeyName: "transactions_bill_id_user_id_fkey";
          columns: ["bill_id", "user_id"];
          isOneToOne: false;
          referencedRelation: "bills";
          referencedColumns: ["id", "user_id"];
        }, { foreignKeyName: "transactions_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }];
      };
    };
    Views: Record<never, never>;
    Functions: {
      upsert_savings_goal:{Args:{p_row:Json};Returns:Json};
      delete_savings_goal:{Args:{p_id:string};Returns:Json};
      reorder_savings_goals:{Args:{p_ids:string[]};Returns:Json};
      upsert_monthly_budget:{Args:{p_row:Json};Returns:Json};
      delete_monthly_budget:{Args:{p_year_month:string;p_rationale:string};Returns:Json};
      upsert_budget_category_target:{Args:{p_row:Json};Returns:Json};
      delete_budget_category_target:{Args:{p_year_month:string;p_category_key:string;p_rationale:string};Returns:Json};
      upsert_forecast_monthly_plan:{Args:{p_row:Json};Returns:Json};
      delete_forecast_monthly_plan:{Args:{p_year_month:string;p_rationale:string};Returns:Json};
      upsert_forecast_monthly_snapshot:{Args:{p_row:Json};Returns:Json};
      delete_forecast_monthly_snapshot:{Args:{p_year_month:string;p_rationale:string};Returns:Json};
      upsert_income_occurrence_override:{Args:{p_row:Json};Returns:Json};
      clear_income_occurrence_override:{Args:{p_income_source_id:string;p_occurrence_month:string;p_rationale:string};Returns:Json};
      confirm_no_klarna_invoice:{Args:{p_period_start:string;p_period_end:string;p_rationale:string;p_evidence_note?:string|null};Returns:Json};
      apply_debt_changes:{Args:{p_rows:Json};Returns:Json};
      settle_debt_with_transaction:{Args:{p_debt_id:string;p_transaction_id:string;p_kind:string;p_rationale:string;p_applied?:Json};Returns:Json};
      settle_bill_with_transaction:{Args:{p_bill_id:string;p_transaction_id:string;p_rationale:string};Returns:Json};
      decide_transfers:{Args:{p_action:string;p_rows:Json};Returns:Json};
      upsert_spend_judgements:{Args:{p_rows:Json};Returns:Json};
      upsert_forecast_assumptions:{Args:{p_rows:Json};Returns:Json};
      apply_accountant_changes:{Args:{p_entity:string;p_rows:Json};Returns:Json};
      upsert_obligation:{Args:{p_obligation:Json};Returns:Json};
      obligation_accounting_snapshot:{Args:Record<never,never>;Returns:Json};
      refresh_obligation_reviews:{Args:{p_reviews:Json};Returns:Json};
      import_source_documents:{Args:{p_documents:Json};Returns:Json};
      reconcile_apply_plan: { Args: { p_user_id:string; p_plan:Json }; Returns:Json };
      reconcile_decide: { Args: { p_user_id:string;p_action:string;p_author:string;p_note:string;p_review_id?:string|null;p_link_id?:string|null;p_draft?:Json }; Returns:Json };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
