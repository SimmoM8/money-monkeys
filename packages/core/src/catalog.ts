import type { ObligationSpend } from "./obligations";
import { economicAmounts } from "./reconciliation";
import type { Category, CategoryInsert, CategoryKind, Subscription, SubscriptionInsert, Debt, DebtInsert, Transaction, IncomeSource, IncomeSourceInsert } from "./database";
import { requireDate, daysInMonth } from "./dates";
import { parseSek, sekInput, checkedAdd } from "./money";
import { transactionsForMonth } from "./cash-flow";

export type CatalogSection = "categories" | "subscriptions" | "debts" | "income";
export type CatalogRow = Category | Subscription | Debt | IncomeSource;
export type CatalogDraft = Record<string, string>;
export type CatalogWrite =
  | { section: "categories"; input: CategoryInsert }
  | { section: "subscriptions"; input: SubscriptionInsert }
  | { section: "debts"; input: DebtInsert }
  | { section: "income"; input: IncomeSourceInsert };
export type CatalogSnapshot = { categories: Category[]; subscriptions: Subscription[]; debts: Debt[]; income: IncomeSource[] };
export type CatalogField = { key: string; label: string; options?: readonly string[]; numeric?: boolean; optional?: boolean };

export const CATALOG_FIELDS: Record<CatalogSection, readonly CatalogField[]> = {
  income: [{ key: "name", label: "Name" }, { key: "amount", label: "Expected amount (SEK)", numeric: true },
    { key: "pay-day", label: "Pay day (1–31)", numeric: true }, { key: "category", label: "Category" },
    { key: "active", label: "Active", options: ["true", "false"] },
    { key: "frequency", label: "Frequency", options: ["monthly", "once"] }, { key: "expected-date", label: "Expected date (YYYY-MM-DD)", optional: true },
    { key: "uncertain", label: "Uncertain income", options: ["false", "true"] }],
  categories: [{ key: "name", label: "Name" }, { key: "kind", label: "Used for", options: ["expense", "income", "both"] }],
  subscriptions: [{ key: "name", label: "Name" }, { key: "amount", label: "Amount (SEK)", numeric: true },
    { key: "cycle", label: "Billing cycle", options: ["monthly", "yearly"] },
    { key: "renewal", label: "Next renewal (YYYY-MM-DD)" }, { key: "category", label: "Category" },
    { key: "status", label: "Status", options: ["active", "cancelled"] }],
  debts: [{ key: "creditor", label: "Creditor" }, { key: "original", label: "Original amount (SEK)", numeric: true },
    { key: "remaining", label: "Remaining balance (SEK)", numeric: true },
    { key: "instalment", label: "Monthly instalment (SEK)", numeric: true },
    { key: "due-day", label: "Due day (1–31)", numeric: true },
    { key: "notes", label: "Notes", optional: true }],
};

export function catalogDraft(section: CatalogSection, today: string, row?: CatalogRow): CatalogDraft {
  if (row && "pay_day" in row) return { name: row.name, amount: sekInput(row.amount_ore),
    "pay-day": String(row.pay_day), category: row.category, active: String(row.active), frequency: row.frequency??"monthly", "expected-date": row.expected_date??"", uncertain: String(row.uncertain??false) };
  if (row && "kind" in row) return { name: row.name, kind: row.kind };
  if (row && "billing_cycle" in row) return { name: row.name, amount: sekInput(row.amount_ore),
    cycle: row.billing_cycle, renewal: row.next_renewal, category: row.category, status: row.status };
  if (row && "creditor" in row) return { creditor: row.creditor, original: sekInput(row.original_amount_ore),
    remaining: sekInput(row.remaining_balance_ore), instalment: sekInput(row.instalment_amount_ore),
    "due-day": String(row.due_day), notes: row.notes ?? "" };
  if (section === "income") return { name: "", amount: "", "pay-day": "25", category: "other-income", active: "true", frequency: "monthly", "expected-date": "", uncertain: "false" };
  if (section === "categories") return { name: "", kind: "both" };
  if (section === "subscriptions") return { name: "", amount: "", cycle: "monthly", renewal: today, category: "subscriptions", status: "active" };
  return { creditor: "", original: "", remaining: "", instalment: "", "due-day": "1", notes: "" };
}

function text(value: string | undefined, field: string, max = 500): string {
  const clean = value?.trim() ?? "";
  if (!clean || clean.length > max || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(clean)) throw new Error("Invalid " + field + ".");
  return clean;
}
function choice<T extends string>(value: string | undefined, allowed: readonly T[], field: string): T {
  if (!allowed.includes(value as T)) throw new Error("Invalid " + field + ".");
  return value as T;
}

/** Preserve existing assignment keys exactly; labels, not keys, are renamed. */
export function categoryKey(value: string): string {
  text(value, "category");
  return value;
}

export function parseBalance(value: string): number {
  return /^0+(?:[.,]0{1,2})?$/.test(value.trim()) ? 0 : parseSek(value);
}

/** Parse complete drafts. For updates, merge existing draft with changed fields first. */
export function parseCatalog(section: CatalogSection, draft: CatalogDraft, existing?: CatalogRow): CatalogWrite {
  if (section === "income") {
    const day = Number(draft["pay-day"]);
    if (!/^\d{1,2}$/.test(draft["pay-day"] ?? "") || day < 1 || day > 31) throw new Error("Pay day must be 1–31.");
    const frequency=choice(draft.frequency??"monthly", ["monthly","once"] as const,"frequency");
    const uncertain=choice(draft.uncertain??"false",["true","false"] as const,"uncertain")==="true";
    const expected_date=draft["expected-date"]?.trim()?requireDate(draft["expected-date"]):null;
    if(frequency==="once"&&!expected_date&&!uncertain)throw new Error("Certain one-off income requires an expected date.");
    return { section, input: { name: text(draft.name, "name"), amount_ore: parseSek(draft.amount ?? ""),
      pay_day: day, category: categoryKey(draft.category ?? ""), active: choice(draft.active, ["true", "false"], "active") === "true",frequency,expected_date,uncertain } };
  }
  if (section === "categories") {
    const name = text(draft.name, "name", 100);
    const kind = choice<CategoryKind>(draft.kind, ["income", "expense", "both"], "kind");
    return { section, input: { key: existing && "key" in existing ? existing.key : name.toLowerCase(), name, kind } };
  }
  if (section === "subscriptions") return { section, input: {
    name: text(draft.name, "name"), amount_ore: parseSek(draft.amount ?? ""),
    billing_cycle: choice(draft.cycle, ["monthly", "yearly"], "billing cycle"),
    next_renewal: requireDate(draft.renewal ?? ""), category: categoryKey(draft.category ?? ""),
    status: choice(draft.status, ["active", "cancelled"], "status"),
  } };
  const original = parseSek(draft.original ?? "");
  const remaining = parseBalance(draft.remaining ?? "");
  const due = Number(draft["due-day"]);
  if (!/^\d{1,2}$/.test(draft["due-day"] ?? "") || !Number.isInteger(due) || due < 1 || due > 31) throw new Error("Due day must be 1–31.");
  if (remaining > original) throw new Error("Remaining balance cannot exceed original amount.");
  return { section, input: { creditor: text(draft.creditor, "creditor"), original_amount_ore: original,
    remaining_balance_ore: remaining, instalment_amount_ore: parseSek(draft.instalment ?? ""),
    due_day: due, notes: draft.notes?.trim() ? text(draft.notes, "notes", 2000) : null } };
}

export function categoryLabel(categories: readonly Category[], key: string): string {
  return categories.find((row) => row.key === key)?.name ?? key;
}

export function subscriptionTotals(rows: readonly Subscription[]) {
  // Annualized cost is exact. Monthly equivalent is rounded once, not per subscription.
  let yearlyOre = 0;
  for (const row of rows) if (row.status === "active") {
    yearlyOre = checkedAdd(yearlyOre, row.billing_cycle === "monthly" ? row.amount_ore * 12 : row.amount_ore);
  }
  return { yearlyOre, monthlyOre: Number((BigInt(yearlyOre) + 6n) / 12n) };
}

export function payoffMonths(debt: Debt): number {
  const balance = BigInt(debt.remaining_balance_ore);
  const instalment = BigInt(debt.instalment_amount_ore);
  return Number((balance + instalment - 1n) / instalment);
}
export function debtTotals(rows: readonly Debt[]) {
  return rows.reduce((totals, row) => ({
    owedOre: checkedAdd(totals.owedOre, row.remaining_balance_ore),
    monthlyOre: checkedAdd(totals.monthlyOre, Math.min(row.remaining_balance_ore, row.instalment_amount_ore)),
    payoffMonths: Math.max(totals.payoffMonths, payoffMonths(row)),
  }), { owedOre: 0, monthlyOre: 0, payoffMonths: 0 });
}
export function debtDueDate(debt: Debt, month: string): string {
  requireDate(month + "-01");
  return month + "-" + String(Math.min(debt.due_day, daysInMonth(Number(month.slice(0,4)), Number(month.slice(5,7))))).padStart(2, "0");
}

export function categoryTotals(transactions: readonly Transaction[], month: string,lines:readonly ObligationSpend[]=[]) {
  const totals = new Map<string, { key: string; incomeOre: number; expenseOre: number }>();
  for (const row of transactionsForMonth(transactions, month)) {
    const amounts = economicAmounts(row);
    if (amounts.incomeOre === 0 && amounts.expenseOre === 0) continue;
    const total = totals.get(row.category) ?? { key: row.category, incomeOre: 0, expenseOre: 0 };
    total.incomeOre = checkedAdd(total.incomeOre, amounts.incomeOre);
    total.expenseOre = checkedAdd(total.expenseOre, amounts.expenseOre);
    totals.set(row.category, total);
  }
  for(const line of lines.filter(l=>l.spend_date.slice(0,7)===month)){
    const total=totals.get("other")??{key:"other",incomeOre:0,expenseOre:0};
    total.expenseOre=checkedAdd(total.expenseOre,line.amount_ore);totals.set("other",total);
  }
  return [...totals.values()].sort((a,b) => a.key.localeCompare(b.key));
}
