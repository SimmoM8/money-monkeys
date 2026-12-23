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
    { key: "first-payment-on", label: "First payment on (YYYY-MM-DD)", optional: true },
    { key: "amount-max", label: "Up to amount (SEK)", numeric: true, optional: true },
    { key: "uncertain", label: "Uncertain income", options: ["false", "true"] }],
  categories: [{ key: "name", label: "Name" }, { key: "kind", label: "Used for", options: ["expense", "income", "both"] }],
  subscriptions: [{ key: "name", label: "Name" }, { key: "amount", label: "Amount (SEK)", numeric: true },
    { key: "cycle", label: "Billing cycle", options: ["monthly", "yearly"] },
    { key: "renewal", label: "Next renewal (YYYY-MM-DD)" }, { key: "category", label: "Category" },
    { key: "status", label: "Status", options: ["active", "cancelled"] }],
  debts: [{ key: "creditor", label: "Creditor" }, { key: "original", label: "Original amount (SEK)", numeric: true },
    { key: "remaining", label: "Remaining balance (SEK)", numeric: true },
    { key: "instalment", label: "Monthly instalment (SEK)", numeric: true, optional:true },
    { key: "due-day", label: "Legacy due day (1–31)", numeric: true, optional:true },
    { key:"label",label:"Short label",optional:true }, {key:"case-ref",label:"Case reference",optional:true},
    {key:"evidence-ref",label:"Evidence reference",optional:true}, {key:"workspace-ref",label:"Replaces workspace entry ID",optional:true},
    {key:"kind",label:"Debt kind",options:["","collector_case","instalment_plan","loan","family","other"],optional:true},
    {key:"status",label:"Status",options:["active","in_plan","with_collector","disputed","settled","needs_review"]},
    {key:"principal",label:"Remaining capital (SEK)",numeric:true,optional:true},
    {key:"fees",label:"Remaining fees (SEK)",numeric:true,optional:true},
    {key:"interest",label:"Remaining interest (SEK)",numeric:true,optional:true},
    {key:"plan-total",label:"Plan instalments total",numeric:true,optional:true},
    {key:"frequency",label:"Plan frequency",options:["","monthly"],optional:true},
    {key:"rate-bps",label:"Annual interest (basis points; 100 = 1%)",numeric:true,optional:true},
    {key:"next-state",label:"Next payment",options:["","scheduled","awaiting_notice","none_due"],optional:true},
    {key:"next-date",label:"Next payment date (YYYY-MM-DD)",optional:true},
    {key:"next-amount",label:"Next payment (SEK)",numeric:true,optional:true},
    {key:"notice-by",label:"Notice expected by (YYYY-MM-DD)",optional:true},
    { key: "notes", label: "Notes", optional: true }],
};

export function catalogDraft(section: CatalogSection, today: string, row?: CatalogRow): CatalogDraft {
  if (row && "pay_day" in row) return { name: row.name, amount: sekInput(row.amount_ore),
    "pay-day": String(row.pay_day), category: row.category, active: String(row.active), frequency: row.frequency??"monthly", "expected-date": row.expected_date??"", "first-payment-on": row.first_payment_on??"", "amount-max": row.max_amount_ore==null?"":sekInput(row.max_amount_ore), uncertain: String(row.uncertain??false) };
  if (row && "key" in row) return { name: row.name, kind: row.kind };
  if (row && "billing_cycle" in row) return { name: row.name, amount: sekInput(row.amount_ore),
    cycle: row.billing_cycle, renewal: row.next_renewal, category: row.category, status: row.status };
  if (row && "creditor" in row) return { creditor: row.creditor, original: sekInput(row.original_amount_ore),
    remaining: sekInput(row.remaining_balance_ore), instalment: row.instalment_amount_ore==null?"":sekInput(row.instalment_amount_ore),
    "due-day": row.due_day==null?"":String(row.due_day), notes: row.notes ?? "",
    label:row.label??"", "case-ref":row.case_ref??"", "evidence-ref":row.evidence_ref??"", "workspace-ref":row.workspace_ref??"",
    kind:row.kind??"",status:row.status??"active",
    principal:row.remaining_principal_ore==null?"":sekInput(row.remaining_principal_ore),
    fees:row.remaining_fees_ore==null?"":sekInput(row.remaining_fees_ore),
    interest:row.remaining_interest_ore==null?"":sekInput(row.remaining_interest_ore),
    "plan-total":row.plan_instalments_total==null?"":String(row.plan_instalments_total),frequency:row.plan_frequency??"",
    "rate-bps":row.interest_rate_bps==null?"":String(row.interest_rate_bps),"next-state":row.next_payment_state??"",
    "next-date":row.next_payment_date??"","next-amount":row.next_payment_ore==null?"":sekInput(row.next_payment_ore),
    "notice-by":row.notice_expected_by??"" };
  if (section === "income") return { name: "", amount: "", "pay-day": "25", category: "other-income", active: "true", frequency: "monthly", "expected-date": "", "first-payment-on": "", "amount-max": "", uncertain: "false" };
  if (section === "categories") return { name: "", kind: "both" };
  if (section === "subscriptions") return { name: "", amount: "", cycle: "monthly", renewal: today, category: "subscriptions", status: "active" };
  return { creditor: "", original: "", remaining: "", instalment: "", "due-day": "", notes: "", status:"active" };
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
    const first_payment_on=draft["first-payment-on"]?.trim()?requireDate(draft["first-payment-on"]):null;
    const amount_ore=parseSek(draft.amount ?? "");
    const max_amount_ore=draft["amount-max"]?.trim()?parseSek(draft["amount-max"]):null;
    if(max_amount_ore!==null&&max_amount_ore<amount_ore)throw new Error("Maximum income cannot be below the baseline amount.");
    if(frequency==="once"&&!expected_date&&!uncertain)throw new Error("Certain one-off income requires an expected date.");
    return { section, input: { name: text(draft.name, "name"), amount_ore,
      pay_day: day, category: categoryKey(draft.category ?? ""), active: choice(draft.active, ["true", "false"], "active") === "true",frequency,expected_date,uncertain,max_amount_ore,first_payment_on } };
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
  const optionalText=(key:string,max=500)=>draft[key]?.trim()?text(draft[key],key,max):null;
  const optionalNumber=(key:string,min:number,max:number)=>{const v=draft[key]?.trim();if(!v)return null;const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max||String(n)!==v)throw new Error("Invalid "+key+".");return n;};
  const optionalMoney=(key:string,zero=false)=>draft[key]?.trim()?(zero?parseBalance(draft[key]!):parseSek(draft[key]!)):null;
  const optionalDate=(key:string)=>draft[key]?.trim()?requireDate(draft[key]!):null;
  const due=optionalNumber("due-day",1,31);
  const principal=optionalMoney("principal",true),fees=optionalMoney("fees",true),interest=optionalMoney("interest",true);
  if([principal,fees,interest].some(v=>v!==null)&&(principal===null||fees===null||interest===null||checkedAdd(checkedAdd(principal,fees),interest)!==remaining))throw new Error("Remaining components must all be supplied and sum to the balance.");
  const state=draft["next-state"]?choice(draft["next-state"],["scheduled","awaiting_notice","none_due"] as const,"next payment state"):null;
  const date=optionalDate("next-date");
  if((state==="scheduled")!==(date!==null))throw new Error("Next payment date is required only for scheduled state.");
  return {section,input:{creditor:text(draft.creditor,"creditor"),original_amount_ore:original,remaining_balance_ore:remaining,
    instalment_amount_ore:optionalMoney("instalment"),due_day:due,notes:optionalText("notes",2000),
    label:optionalText("label"),case_ref:optionalText("case-ref"),evidence_ref:optionalText("evidence-ref",2000),workspace_ref:optionalText("workspace-ref"),
    kind:draft.kind?choice(draft.kind,["collector_case","instalment_plan","loan","family","other"] as const,"kind"):null,
    status:choice(draft.status??"active",["active","in_plan","with_collector","disputed","settled","needs_review"] as const,"status"),
    remaining_principal_ore:principal,remaining_fees_ore:fees,remaining_interest_ore:interest,
    plan_instalments_total:optionalNumber("plan-total",1,2147483647),plan_frequency:draft.frequency?choice(draft.frequency,["monthly"] as const,"frequency"):null,
    interest_rate_bps:optionalNumber("rate-bps",0,100000),next_payment_state:state,next_payment_date:date,next_payment_ore:optionalMoney("next-amount"),notice_expected_by:optionalDate("notice-by")}};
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
  if (!debt.instalment_amount_ore) return 0;
  const instalment = BigInt(debt.instalment_amount_ore);
  return Number((balance + instalment - 1n) / instalment);
}
export function debtTotals(rows: readonly Debt[]) {
  return rows.reduce((totals, row) => ({
    owedOre: checkedAdd(totals.owedOre, row.remaining_balance_ore),
    monthlyOre: checkedAdd(totals.monthlyOre, Math.min(row.remaining_balance_ore, row.instalment_amount_ore??0)),
    payoffMonths: Math.max(totals.payoffMonths, payoffMonths(row)),
  }), { owedOre: 0, monthlyOre: 0, payoffMonths: 0 });
}
export function debtDueDate(debt: Debt, month: string): string | null {
  requireDate(month + "-01");
  if(debt.due_day==null)return null;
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
