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

/** Mirrors the v1 migration. Regenerate/check against Supabase after applying it. */
export type Database = {
  public: {
    Tables: {
      bills: {
        Row: Bill;
        Insert: BillInsert;
        Update: BillUpdate;
        Relationships: [];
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
        }];
      };
    };
    Views: Record<never, never>;
    Functions: Record<never, never>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
