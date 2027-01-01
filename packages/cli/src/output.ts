import { formatSek, type BillOccurrence, payoffMonths } from "@money-monkeys/core";
import type { Result } from "./commands";

function clean(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, " ");
}

export function table(headers: string[], rows: string[][]): string {
  const cleanRows = [headers, ...rows].map((row) => row.map(clean));
  const widths = headers.map((_, i) => cleanRows.reduce((max, row) => Math.max(max, row[i]?.length ?? 0), 0));
  const line = (row: string[]) => widths.map((width, i) => (row[i] ?? "").padEnd(width)).join("  ").trimEnd();
  return [line(cleanRows[0]!), widths.map((width) => "-".repeat(width)).join("  "),
    ...cleanRows.slice(1).map(line)].join("\n");
}

function occurrenceTable(rows: readonly BillOccurrence[]): string {
  if (!rows.length) return "None.";
  return table(["Bill ID", "Title", "Due", "Outstanding", "Status"], rows.map((row) =>
    [row.bill.id, row.bill.title, row.dueDate, formatSek(row.remainingOre), row.status]));
}

export function renderResult(result: Result, json: boolean): string {
  if (result.kind === "extended") {
    if(json)return JSON.stringify({ ok: true, command: result.data.command, data: result.data.result });
    if(result.data.command==="summary"){
      const report=result.data.result as {rows:{key:string;incomeOre:number;expenseOre:number;netOre:number}[];accounting:{trueSpendOre:number;trueIncomeOre:number;legacyExpenseOre:number;consumptionOre:number;transfersOre:number;debtRepaymentsOre:number;obligationSpendOre:number;settlementsOre:number;unresolvedCount:number};undated_obligation_lines?:unknown[]};
      const a=report.accounting;
      return ["True spend: "+formatSek(a.trueSpendOre)+" | True income: "+formatSek(a.trueIncomeOre)+" | Legacy expense: "+formatSek(a.legacyExpenseOre),
        "Consumption: "+formatSek(a.consumptionOre)+" | Transfers: "+formatSek(a.transfersOre)+" | Debt repayments: "+formatSek(a.debtRepaymentsOre)+" | Obligation lines: "+formatSek(a.obligationSpendOre)+" | Settlements: "+formatSek(a.settlementsOre),
        "Unresolved transactions: "+a.unresolvedCount+" | Undated obligation lines: "+(report.undated_obligation_lines?.length??0),
        table(["Group","Income","True spend","Net"],report.rows.map(row=>[row.key,formatSek(row.incomeOre),formatSek(row.expenseOre),formatSek(row.netOre)]))].join("\n");
    }
    return JSON.stringify(result.data.result,null,2);
  }
  if (json) return JSON.stringify({ ok: true, command: "section" in result.data ? result.kind.replace("catalog", result.data.section) : result.kind==="forecast-runway"?"forecast":result.kind, data: result.kind==="forecast-runway"?{until:"next-income",...result.data}:result.data });
  switch (result.kind) {
    case "balance-show": case "balance-set": return result.data.balance
      ? "Available balance: " + formatSek(result.data.balance.amountOre) + " (as of " + result.data.balance.asOf + ")"
      : "No balance snapshot. Use balance set SEK.";
    case "due": return [
      "Due through " + result.data.through + " (known total, including overdue) · " + formatSek(result.data.totalOre),
      ...result.data.warnings.map(w=>w.message),
      ...(result.data.assumptions??[]).map(a=>"Assumption (not known due): "+a.expected_date+" · "+a.name+" · "+a.confidence+" · "+formatSek(a.min_amount_ore)+"–"+formatSek(a.max_amount_ore)),
      table(["Type", "ID", "Name", "Due", "Amount", "Status"], result.data.items.map((row) =>
        [row.source, row.id, row.name, row.dueDate, formatSek(row.amountOre), row.dueDateEstimated ? "Date unknown; reserved now" : row.overdue ? "Overdue" : "Due"])),
    ].join("\n");
    case "safe-to-spend": case "forecast-runway": {
      const data = result.data;
      const money = (value: number | null) => value === null ? "Unavailable" : formatSek(value);
      return [
        "Runway status: "+data.status,
        "Next certain income: " + (data.payday ?? "No certain income date") + (data.daysUntilPayday === null ? "" : " (" + data.daysUntilPayday + " days)"),
        "Balance: " + (data.balance ? money(data.balance.amountOre) + " ("+(data.balanceSource??"manual")+") as of " + data.balance.asOf : "Not set"),
        "Expected certain income: "+money(data.nextCertainIncomeOre)+(data.nextCertainIncomeMaxOre!==data.nextCertainIncomeOre?"–"+money(data.nextCertainIncomeMaxOre):""),
        "Known due before payday: " + money(data.dueOre),
        "Known cash after commitments: "+money(data.knownCashAfterCommitmentsOre),
        ...(data.fallbackThrough?["Known due through "+data.fallbackThrough+": "+money(data.fallbackDueOre??null)]:[]),
        "Due on payday (timing not guaranteed): "+money(data.sameDayDueOre),
        ...data.warnings.map(w=>w.message),
        ...data.assumptions.map(a=>"Accountant assumption: "+a.expected_date+" · "+a.name+" · "+a.direction+" · "+a.confidence+" · "+formatSek(a.min_amount_ore)+"–"+formatSek(a.max_amount_ore)),
        table(["Scenario (cumulative confidence)","Projected low","Projected high"],data.assumptionScenarios.map(a=>[a.confidence,money(a.minProjectedOre),money(a.maxProjectedOre)])),
        ...data.uncertainIncome.map(row=>"Excluded uncertain income: "+row.name+" · "+formatSek(row.amountOre)+" · "+(row.expectedDate??"Date unknown")),
        "Safe to spend (certain commitments only): " + money(data.safeToSpendOre) + " | Per day: " + money(data.perDayOre),
        (data.balanceNeedsReview ? "Balance may be outdated. Confirm it before spending. " : "") + "Balance snapshot — sync linked banks or update after money moves. Planned commitments may overlap.",
        table(["Type", "Name", "Due", "Amount", "Status"], data.items.map((row) =>
          [row.source, row.name, row.dueDate, formatSek(row.amountOre), row.dueDateEstimated ? "Date unknown; reserved now" : row.overdue ? "Overdue" : "Due"])),
      ].join("\n");
    }
    case "forecast": return [...(result.data.rolling ? [
      "Projected account balance from monthly budgets (or recorded forecast plans where no budget exists). Savings set aside remain in the account.",
      table(["Month","Source","Income","Spending","Savings set aside","Account balance at month end","Account balance excluding projected savings"],
        result.data.rolling.months.map(m=>[m.yearMonth,m.source==="budget"?"Monthly budget":m.source==="plan"?"Forecast plan":"Not recorded",
          m.expectedInOre===null?"—":formatSek(m.expectedInOre),m.expectedOutOre===null?"—":formatSek(m.expectedOutOre),
          m.source==="budget"?formatSek(m.plannedSavingsOre):"—",
          m.endBalanceOre===null?"—":formatSek(m.endBalanceOre),
          m.endBalanceExcludingSavingsOre==null?"—":formatSek(m.endBalanceExcludingSavingsOre)])),
    ] : []), "Full calendar month projections of scheduled commitments (not actual transactions; unknown amounts excluded)", table(
      ["Month", "Certain income", "Uncertain (excluded)", "Known outflows", "Obligations", "Savings", "Cumulative"],
      result.data.months.map((row) => [row.month, formatSek(row.incomeOre), formatSek(row.uncertainIncomeOre),formatSek(row.expenseOre),formatSek(row.obligationsOre),formatSek(row.savingsOre), formatSek(row.cumulativeSavingsOre)])
    ),table(["Month","Scenario","Projected savings low","Projected savings high"],result.data.months.flatMap(row=>row.assumptionScenarios.map(a=>[row.month,a.confidence,formatSek(a.minProjectedOre!),formatSek(a.maxProjectedOre!)]))),...result.data.months.flatMap(row=>row.assumptions.map(a=>row.month+" · "+a.name+" · "+a.direction+" · "+a.confidence+" · "+formatSek(a.min_amount_ore)+"–"+formatSek(a.max_amount_ore))),...new Set(result.data.months.flatMap(row=>row.warnings.map(w=>w.message)))].join("\n");
    case "catalog-list": {
      const { section, rows, totals } = result.data;
      if (section === "income") return table(["ID", "Name", "Expected amount", "Pay day", "Frequency", "Expected date", "Uncertain", "Category", "Active"], rows.flatMap((row) =>
        "pay_day" in row ? [[row.id, row.name, formatSek(row.amount_ore), String(row.pay_day),row.frequency??"monthly",row.expected_date??"—",String(row.uncertain??false), row.category, String(row.active)]] : []));
      if (section === "categories") return table(["ID", "Key", "Name", "Kind"], rows.flatMap((row) =>
        "key" in row ? [[row.id, row.key, row.name, row.kind]] : []));
      if (section === "subscriptions") return [
        totals && "yearlyOre" in totals ? "Monthly equivalent: " + formatSek(totals.monthlyOre) + " | Annual: " + formatSek(totals.yearlyOre) : "",
        table(["ID", "Name", "Amount", "Cycle", "Next renewal", "Category", "Status"], rows.flatMap((row) =>
          "billing_cycle" in row ? [[row.id, row.name, formatSek(row.amount_ore), row.billing_cycle, row.next_renewal, row.category, row.status]] : [])),
      ].join("\n");
      return [
        totals && "owedOre" in totals ? "Total owed: " + formatSek(totals.owedOre) + " | Monthly instalments: " + formatSek(totals.monthlyOre) + " | Payoff estimate: " + totals.payoffMonths + " months" : "",
        table(["ID", "Creditor", "Original", "Remaining", "Instalment", "Due day", "Months left", "Notes"], rows.flatMap((row) =>
          "creditor" in row ? [[row.id, row.creditor, formatSek(row.original_amount_ore), formatSek(row.remaining_balance_ore), row.instalment_amount_ore===null?"—":formatSek(row.instalment_amount_ore), String(row.due_day), String(payoffMonths(row)), row.notes ?? ""]] : [])),
      ].join("\n");
    }
    case "help": return result.data.usage;
    case "login": case "whoami": return table(["User ID", "Email"], [[result.data.userId, result.data.email ?? ""]]);
    case "logout": return "Signed out.";
    case "overview": {
      const { month, summary, stillToPayOre, overdue, dueSoon, history } = result.data;
      return [
        "Overview — " + month,
        table(["Income", "Net spending", "Net", "Still to pay"], [[formatSek(summary.incomeOre),
          formatSek(summary.expenseOre), formatSek(summary.netOre), formatSek(stillToPayOre)]]),
        "Overdue bills", occurrenceTable(overdue), "Due today through seven days ahead", occurrenceTable(dueSoon),
        ...(summary.unresolvedCount ? ["Provisional: "+summary.unresolvedCount+" unresolved entries; use reconcile report."] : []),
        "Six-month history", table(["Month", "Income", "Net spending", "Net"], history.map((row) =>
          [row.month, formatSek(row.incomeOre), formatSek(row.expenseOre), formatSek(row.netOre)])),
      ].join("\n\n");
    }
    case "bills-list": return [
      "Bill schedules",
      result.data.bills.length ? table(["ID", "Title", "First due", "Amount", "Repeat", "Category", "Schedule status"],
        result.data.bills.map((row) => [row.id, row.title, row.due_date, formatSek(row.amount_ore), row.recurrence, row.category, row.status])) : "None.",
      "Upcoming and overdue occurrences", occurrenceTable(result.data.occurrences),
    ].join("\n\n");
    case "tx-list": return result.data.length ? table(["ID", "Date", "Description", "Direction", "Amount", "Category", "Bill ID", "Occurrence"],
      result.data.map((row) => [row.id, row.transaction_date, row.description, row.direction,
        formatSek(row.amount_ore), row.category, row.bill_id ?? "", row.occurrence_date ?? ""])) : "No transactions.";
    default: return "Success: " + result.kind + " " + result.data.id;
  }
}

export function renderError(message: string, json: boolean): string {
  return json ? JSON.stringify({ ok: false, error: clean(message) }) : "Error: " + clean(message);
}

/** A consumer such as head may close stdout before the write completes. */
const pipeHandlers=new WeakSet<NodeJS.WriteStream>();
export function installPipeHandler(stream:NodeJS.WriteStream,exit:(code:number)=>void=process.exit){
 if(pipeHandlers.has(stream))return;
 pipeHandlers.add(stream);
 stream.on("error",(error:NodeJS.ErrnoException)=>{
   if(error.code==="EPIPE")exit(0);
   else throw error;
 });
}
