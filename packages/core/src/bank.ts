/** Portable, deterministic bank normalization used by both clients and Edge Functions. */
export type BankRule = { id: string; match_pattern: string; category_id: string; priority: number };
export type BankCategory = { id: string; key: string };
export type BankTransaction = {
  entry_reference?: string; transaction_id?: string; transaction_amount: { currency: string; amount: string };
  credit_debit_indicator: string; status: string; booking_date?: string; value_date?: string; transaction_date?: string;
  merchant_category_code?: string; category?: string; bank_transaction_code?: unknown;
  creditor?: { name?: string }; debtor?: { name?: string }; remittance_information?: string[];
};
export type ImportedTransaction = {
  user_id: string; bank_account_id: string; external_id: string; booking_status: "BOOK";
  amount_ore: number; direction: "income" | "expense"; transaction_date: string;
  description: string; raw_description: string; counterparty: string | null;
  category: string; category_source: "rule" | null; needs_review: boolean;
  metadata?: { [key:string]: string }; reconciliation_pending?:boolean;
};
export function bankAmountOre(value: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error("Unsupported bank amount.");
  const amount = (BigInt(match[2]!) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"))) * (match[1] ? -1n : 1n);
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < -BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Unsupported bank amount.");
  return Number(amount);
}
export function normalizedParty(text: string): string {
  return text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}
export function matchBankRule(text: string, rules: readonly BankRule[]): BankRule | undefined {
  const normalized = normalizedParty(text);
  return [...rules].sort((a,b) => b.priority - a.priority || a.id.localeCompare(b.id))
    .find((rule) => normalizedParty(rule.match_pattern) !== "" && normalized.includes(normalizedParty(rule.match_pattern)));
}
/** Stable entry_reference is optional. Refuse ambiguous IDs rather than collapse legitimate identical payments. */
export function mapBankTransaction(tx: BankTransaction, owner: string, account: string, rules: readonly BankRule[], categories: readonly BankCategory[], aspspName = ""): ImportedTransaction | null {
  if (tx.status !== "BOOK" || tx.transaction_amount.currency !== "SEK" || !tx.entry_reference?.trim()) return null;
  if (tx.credit_debit_indicator !== "CRDT" && tx.credit_debit_indicator !== "DBIT") throw new Error("Unsupported bank direction.");
  const amount = Math.abs(bankAmountOre(tx.transaction_amount.amount));
  if (!amount) return null;
  const date = tx.booking_date ?? tx.value_date ?? tx.transaction_date;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) throw new Error("Invalid bank date.");
  const direction = tx.credit_debit_indicator === "CRDT" ? "income" : "expense";
  const counterparty = (direction === "income" ? tx.debtor?.name : tx.creditor?.name)?.trim().slice(0,500) || null;
  const raw = (tx.remittance_information ?? []).join(" ").slice(0,4000);
  const rule = matchBankRule((counterparty ?? "") + " " + raw, rules);
  const category = categories.find((row) => row.id === rule?.category_id)?.key;
  const metadata:Record<string,string> = {};
  if(typeof tx.merchant_category_code==="string") metadata.bank_merchant_category_code=tx.merchant_category_code.slice(0,100);
  if(typeof tx.category==="string"&&tx.category.trim()) metadata[ /klarna/i.test(aspspName)?"klarna_category":"bank_original_category"]=tx.category.slice(0,500);
  return { user_id: owner, bank_account_id: account, external_id: tx.entry_reference, booking_status: "BOOK",
    amount_ore: amount, direction, transaction_date: date, description: (counterparty || raw || "Bank transaction").slice(0,500),
    raw_description: raw, counterparty, category: category ?? "other", category_source: category ? "rule" : null, needs_review: !category, ...(Object.keys(metadata).length?{metadata}:{}), ...(/klarna/i.test(aspspName)||/klarna/i.test((counterparty??"")+" "+raw)?{reconciliation_pending:true}:{}) };
}
export function deduplicateBankRows(rows: readonly ImportedTransaction[]): ImportedTransaction[] {
  return [...new Map(rows.map((row) => [JSON.stringify([row.user_id,row.bank_account_id,row.external_id]),row])).values()];
}
export type RecurringInput = { id: string; direction: "income" | "expense"; amount_ore: number; transaction_date: string; category: string; counterparty?: string | null; bank_account_id?: string | null };
export type RecurringSuggestion = { id: string; kind: "subscription" | "income"; name: string; amountOre: number; cycle: "monthly" | "yearly"; day: number; nextDate: string; category: string; evidence: string[] };
export function recurringSuggestions(rows: readonly RecurringInput[], today?:string): RecurringSuggestion[] {
  const groups = new Map<string, RecurringInput[]>();
  for (const row of rows) {
    if (!row.bank_account_id || !row.counterparty || row.amount_ore <= 0) continue;
    const key = JSON.stringify([row.bank_account_id, row.direction, normalizedParty(row.counterparty)]);
    const group = groups.get(key) ?? [];
    group.push(row); groups.set(key,group);
  }
  const result: RecurringSuggestion[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a,b) => a.transaction_date.localeCompare(b.transaction_date) || a.id.localeCompare(b.id));
    const last = sorted.at(-1)!;
    const similar = sorted.filter((row) => Math.abs(row.amount_ore-last.amount_ore) <= Math.max(100, last.amount_ore * .05));
    if (similar.length < 2) continue;
    const gaps = similar.slice(1).map((row,i) => (Date.parse(row.transaction_date)-Date.parse(similar[i]!.transaction_date))/86400000);
    const monthly = similar.length >= 3 && gaps.every((gap) => gap >= 25 && gap <= 35);
    const yearly = gaps.every((gap) => gap >= 350 && gap <= 380);
    if (!monthly && (!yearly || last.direction === "income")) continue;
    if (today && (Date.parse(today)-Date.parse(last.transaction_date))/86400000 > (monthly?45:400)) continue;
    const day = Number(last.transaction_date.slice(8));
    const date = new Date(last.transaction_date.slice(0,7)+"-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth()+(monthly?1:12));
    const month = date.toISOString().slice(0,7);
    date.setUTCMonth(date.getUTCMonth()+1,0);
    const nextDate = month+"-"+String(Math.min(day,date.getUTCDate())).padStart(2,"0");
    result.push({ id: encodeURIComponent(JSON.stringify([last.bank_account_id,last.direction,normalizedParty(last.counterparty!)])), kind: last.direction === "income" ? "income" : "subscription",
      name: last.counterparty!, amountOre: last.amount_ore, cycle: monthly?"monthly":"yearly", day, nextDate,
      category: last.category, evidence: similar.map((row)=>row.id) });
  }
  return result.sort((a,b)=>a.id.localeCompare(b.id));
}
