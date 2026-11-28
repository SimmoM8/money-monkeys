/** Shared domain primitives. Monetary values are integer öre. */
export const CURRENCY = "SEK" as const;
export type Currency = typeof CURRENCY;
export type TransactionDirection = "income" | "expense";
export type AmountOre = number;

export type { Bill, BillInsert, BillUpdate, BillRecurrence, BillStatus, Transaction, TransactionInsert, TransactionUpdate, DateOnly, Timestamp, Database } from "./database";
export { createSupabaseClient } from "./supabase";
export type { MoneyMonkeysClient, SupabaseOptions, Session, User } from "./supabase";
