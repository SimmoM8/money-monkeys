/** Shared domain primitives. Monetary values are integer öre. */
export const CURRENCY = "SEK" as const;
export type Currency = typeof CURRENCY;
export type TransactionDirection = "income" | "expense";
export type AmountOre = number;
