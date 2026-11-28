import type { AmountOre, TransactionDirection } from "./index";

export type BillRecurrence = "none" | "monthly";
export type BillStatus = "pending" | "paid" | "cancelled";

/** SQL date (YYYY-MM-DD) and timestamptz values returned as strings. */
export type DateOnly = string;
export type Timestamp = string;

type OwnedRecord = {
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
};

type DefaultedFields = keyof OwnedRecord;
export type BillInsert = Omit<Bill, DefaultedFields | "recurrence" | "status"> &
  Partial<Pick<Bill, DefaultedFields | "recurrence" | "status">>;
export type TransactionInsert = Omit<Transaction, DefaultedFields | "bill_id" | "occurrence_date"> &
  Partial<Pick<Transaction, DefaultedFields | "bill_id" | "occurrence_date">>;
export type BillUpdate = Partial<Omit<Bill, "id" | "user_id" | "created_at" | "updated_at">>;
export type TransactionUpdate = Partial<Omit<Transaction, "id" | "user_id" | "created_at" | "updated_at">>;

export type CategoryKind = "income" | "expense" | "both";
export type BillingCycle = "monthly" | "yearly";
export type SubscriptionStatus = "active" | "cancelled";
type CatalogOwned = Pick<OwnedRecord, "id" | "user_id" | "created_at" | "updated_at">;
export type Category = CatalogOwned & { key: string; name: string; kind: CategoryKind };
export type Subscription = CatalogOwned & {
  name: string; amount_ore: AmountOre; billing_cycle: BillingCycle; next_renewal: DateOnly;
  category: string; status: SubscriptionStatus;
};
export type Debt = CatalogOwned & {
  creditor: string; original_amount_ore: AmountOre; remaining_balance_ore: AmountOre;
  instalment_amount_ore: AmountOre; due_day: number; notes: string | null;
};
export type IncomeSource = CatalogOwned & { name: string; amount_ore: AmountOre; pay_day: number; category: string; active: boolean };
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

export type CurrentBalance = { user_id: string; amount_ore: AmountOre; as_of: Timestamp };
export type CurrentBalanceInsert = { user_id?: string; amount_ore: AmountOre; as_of?: Timestamp };
export type CurrentBalanceUpdate = Partial<Pick<CurrentBalance, "amount_ore" | "as_of">>;

/** Mirrors the v1 through v1.3 migrations. Regenerate/check against Supabase after applying it. */
export type Database = {
  public: {
    Tables: {
      current_balances: { Row: CurrentBalance; Insert: CurrentBalanceInsert; Update: CurrentBalanceUpdate; Relationships: [] };
      income_sources: { Row: IncomeSource; Insert: IncomeSourceInsert; Update: IncomeSourceUpdate;
        Relationships: [{ foreignKeyName: "income_sources_user_id_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }] };
      categories: { Row: Category; Insert: CategoryInsert; Update: CategoryUpdate; Relationships: [] };
      subscriptions: { Row: Subscription; Insert: SubscriptionInsert; Update: SubscriptionUpdate;
        Relationships: [{ foreignKeyName: "subscriptions_user_id_category_fkey"; columns: ["user_id", "category"]; isOneToOne: false; referencedRelation: "categories"; referencedColumns: ["user_id", "key"] }] };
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
    Functions: Record<never, never>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
