import { monthBounds, parseSek, requireDate, type BillInsert, type BillUpdate, type TransactionInsert, CATALOG_FIELDS, catalogDraft, parseCatalog, categoryKey, type CatalogSection, type CatalogDraft, requireForecastMonths, DEFAULT_FORECAST_MONTHS, DEFAULT_DUE_DAYS, requireDueDays, parseCurrentBalance } from "@money-monkeys/core";

export type Command =
  | { kind: "catalog-list"; section: CatalogSection }
  | { kind: "catalog-add"; section: CatalogSection; draft: CatalogDraft }
  | { kind: "catalog-update"; section: CatalogSection; id: string; draft: CatalogDraft }
  | { kind: "due"; days: number }
  | { kind: "safe-to-spend" }
  | { kind: "balance-show" }
  | { kind: "balance-set"; amountOre: number }
  | { kind: "forecast"; months: number }
  | { kind: "forecast-runway" }
  | { kind: "help" }
  | { kind: "login"; refreshToken: boolean }
  | { kind: "logout" }
  | { kind: "whoami" }
  | { kind: "overview" }
  | { kind: "bills-list" }
  | { kind: "bills-add"; input: BillInsert }
  | { kind: "bills-update"; id: string; input: BillUpdate }
  | { kind: "bills-delete"; id: string }
  | { kind: "tx-delete"; id: string }
  | { kind: "tx-list"; month: string | null }
  | { kind: "tx-add"; input: TransactionInsert };

export type Parsed = { json: boolean; command: Command };

const specs: Record<string, { values: string[]; switches?: string[] }> = {
  login: { values: [], switches: ["refresh-token"] },
  logout: { values: [] }, whoami: { values: [] }, overview: { values: [] },
  forecast: { values: ["months","until"] },
  due: { values: ["days"] }, "safe-to-spend": { values: [] },
  "bills-list": { values: [] },
  "bills-add": { values: ["title", "amount", "due", "recurrence", "category", "notes"] },
  "bills-update": { values: ["id", "title", "amount", "due", "recurrence", "category", "notes", "status"] },
  "bills-delete": { values: ["id"], switches: ["yes"] },
  "tx-list": { values: ["month"] },
  "tx-add": { values: ["description", "amount", "date", "direction", "category", "notes", "bill-id", "occurrence-date"] },
  "tx-delete": { values: ["id"], switches: ["yes"] },
};

export const HELP = [
  "money-monkeys [--json] <command>",
  "login [--refresh-token]   (token only from stdin or MONEY_MONKEYS_REFRESH_TOKEN)",
  "logout | whoami | overview",
  "bills list",
  "bills add --title TEXT --amount SEK --due YYYY-MM-DD [--recurrence none|monthly] [--category TEXT] [--notes TEXT]",
  "bills update --id UUID [--title TEXT] [--amount SEK] [--due YYYY-MM-DD] [--recurrence none|monthly] [--category TEXT] [--notes TEXT] [--status pending|cancelled]",
  "tx list [--month YYYY-MM]",
  "tx add --description TEXT --amount SEK --date YYYY-MM-DD --direction income|expense [--category TEXT] [--notes TEXT]",
  "       [--bill-id UUID --occurrence-date YYYY-MM-DD] (linked expense only)",
  "categories list | add --name TEXT [--kind income|expense|both] | update --id UUID [--name TEXT] [--kind KIND]",
  "subscriptions list | add --name TEXT --amount SEK --renewal YYYY-MM-DD [--cycle monthly|yearly] [--category KEY] [--status active|cancelled]",
  "subscriptions update --id UUID [any add field]",
  "debts list | add --creditor TEXT --original SEK --remaining SEK [--instalment SEK] [--due-day 1..31] [--notes TEXT]",
  "debts update --id UUID [any add field]",
  "forecast [--months 1..120] | forecast --until next-income",
  "due [--days 0..366] | safe-to-spend | balance show | balance set SEK",
  "income list | add --name TEXT --amount SEK [--pay-day 1..31] [--frequency monthly|once] [--expected-date YYYY-MM-DD] [--first-payment-on YYYY-MM-DD] [--amount-max SEK] [--uncertain true|false] [--category KEY] [--active true|false]",
  "income update --id UUID [any add field]",
  "Use --json anywhere for one JSON result. No credentials in arguments.",
].join("\n");

function requireText(value: string, field: string, max = 500): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(trimmed)) {
    throw new Error("Invalid " + field + ".");
  }
  return trimmed;
}

function notes(value: string): string | null {
  return value.trim() ? requireText(value, "notes", 2000) : null;
}

function uuid(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error("Invalid UUID.");
  return value.toLowerCase();
}

function recurrence(value: string): "none" | "monthly" {
  if (value !== "none" && value !== "monthly") throw new Error("Recurrence must be none or monthly.");
  return value;
}

function direction(value: string): "income" | "expense" {
  if (value !== "income" && value !== "expense") throw new Error("Direction must be income or expense.");
  return value;
}

export function parseArgs(argv: readonly string[]): Parsed {
  const json = argv.includes("--json");
  if (argv.filter((arg) => arg === "--json").length > 1) throw new Error("Duplicate --json.");
  const args = argv.filter((arg) => arg !== "--json");
  if (!args.length || (args.length === 1 && ["help", "--help", "-h"].includes(args[0]!))) return { json, command: { kind: "help" } };
  const top = args.shift();
  if (top === "balance") {
    if (args.length === 1 && args[0] === "show") return { json, command: { kind: "balance-show" } };
    if (args.length === 2 && args[0] === "set") return { json, command: { kind: "balance-set", amountOre: parseCurrentBalance(args[1]!) } };
    throw new Error("Use balance show or balance set SEK.");
  }
  if (top === "categories" || top === "subscriptions" || top === "debts" || top === "income") {
    const action = args.shift();
    if (action === "list" && args.length === 0) return { json, command: { kind: "catalog-list", section: top } };
    if (action !== "add" && action !== "update") throw new Error("Unknown catalog command.");
    const draft: CatalogDraft = {};
    let id: string | undefined;
    while (args.length) {
      const flag = args.shift()!;
      const field = flag.slice(2);
      if (!flag.startsWith("--") || !(CATALOG_FIELDS[top].some((item) => item.key === field) || (field === "id" && action === "update"))) throw new Error("Unknown catalog option.");
      const value = args.shift();
      if (value === undefined || value.startsWith("--")) throw new Error("Option requires a value.");
      if (field === "id") {
        if (id !== undefined) throw new Error("Duplicate option.");
        id = uuid(value);
      } else {
        if (Object.hasOwn(draft, field)) throw new Error("Duplicate option.");
        draft[field] = value;
      }
    }
    if (action === "add") {
      // Required fields cannot silently default to today's date or first due day.
      const required = top === "categories" ? ["name"] : top === "subscriptions" ? ["name", "amount", "renewal"] : top === "income" ? (draft.frequency==="once"?["name","amount"]:["name","amount","pay-day"]) : ["creditor", "original", "remaining"];
      if (required.some((field) => !Object.hasOwn(draft, field))) throw new Error("Missing required catalog field.");
      parseCatalog(top, { ...catalogDraft(top, "2000-01-01"), ...draft });
      return { json, command: { kind: "catalog-add", section: top, draft } };
    }
    if (!id || !Object.keys(draft).length) throw new Error("Provide --id and at least one field to update.");
    return { json, command: { kind: "catalog-update", section: top, id, draft } };
  }
  if (!top || !["login", "logout", "whoami", "overview", "forecast", "due", "safe-to-spend", "bills", "tx"].includes(top)) {
    throw new Error("Unknown command. Use --help.");
  }
  const kind = top === "bills" || top === "tx" ? top + "-" + args.shift() : top;
  if (!kind || !Object.hasOwn(specs, kind)) throw new Error("Unknown command. Use --help.");
  const spec = specs[kind]!;
  const flags = new Map<string, string>();
  while (args.length) {
    const flag = args.shift()!;
    if (!flag.startsWith("--")) throw new Error("Unexpected positional argument. Credentials must never be passed in arguments.");
    const name = flag.slice(2);
    if (flags.has(name)) throw new Error("Duplicate option.");
    if (spec.switches?.includes(name)) { flags.set(name, "true"); continue; }
    if (!spec.values.includes(name)) throw new Error("Unknown option for this command.");
    const value = args.shift();
    if (value === undefined || value.startsWith("--")) throw new Error("Option requires a value.");
    flags.set(name, value);
  }
  const get = (name: string) => {
    const value = flags.get(name);
    if (value === undefined) throw new Error("Missing required --" + name + ".");
    return value;
  };
  let command: Command;
  switch (kind) {
    case "due": {
      const value = flags.get("days");
      if (value !== undefined && !/^\d+$/.test(value)) throw new Error("Due days must be an integer from 0 to 366.");
      command = { kind, days: requireDueDays(value === undefined ? DEFAULT_DUE_DAYS : Number(value)) };
      break;
    }
    case "safe-to-spend": command = { kind }; break;
    case "forecast": {
      const value = flags.get("months"),until=flags.get("until");
      if(until!==undefined){if(until!=="next-income"||value!==undefined)throw new Error("Use forecast --until next-income without --months.");command={kind:"forecast-runway"};break;}
      if (value !== undefined && !/^\d+$/.test(value)) throw new Error("Forecast months must be an integer from 1 to 120.");
      command = { kind, months: requireForecastMonths(value === undefined ? DEFAULT_FORECAST_MONTHS : Number(value)) };
      break;
    }
    case "login": command = { kind, refreshToken: flags.has("refresh-token") }; break;
    case "logout": case "whoami": case "overview": case "bills-list": command = { kind }; break;
    case "bills-add": command = { kind, input: {
      title: requireText(get("title"), "title"), amount_ore: parseSek(get("amount")),
      due_date: requireDate(get("due")), recurrence: recurrence(flags.get("recurrence") ?? "none"),
      category: categoryKey(flags.get("category") ?? "other"),
      notes: notes(flags.get("notes") ?? ""),
    } }; break;
    case "bills-update": {
      const input: BillUpdate = {};
      if (flags.has("title")) input.title = requireText(get("title"), "title");
      if (flags.has("amount")) input.amount_ore = parseSek(get("amount"));
      if (flags.has("due")) input.due_date = requireDate(get("due"));
      if (flags.has("recurrence")) input.recurrence = recurrence(get("recurrence"));
      if (flags.has("category")) input.category = categoryKey(get("category"));
      if (flags.has("notes")) input.notes = notes(get("notes"));
      if (flags.has("status")) {
        const status = get("status");
        if (status !== "pending" && status !== "cancelled") throw new Error("Status must be pending or cancelled; record an expense to settle a bill.");
        input.status = status;
      }
      if (!Object.keys(input).length) throw new Error("Provide at least one field to update.");
      command = { kind, id: uuid(get("id")), input };
      break;
    }
    case "bills-delete": case "tx-delete": throw new Error("Core finance deletion is not allowed from the CLI.");
    case "tx-list": {
      const month = flags.get("month") ?? null;
      if (month !== null) monthBounds(month);
      command = { kind, month }; break;
    }
    case "tx-add": {
      const input: TransactionInsert = {
        description: requireText(get("description"), "description"), amount_ore: parseSek(get("amount")),
        transaction_date: requireDate(get("date")), direction: direction(get("direction")),
        category: categoryKey(flags.get("category") ?? "other"), notes: notes(flags.get("notes") ?? ""),
      };
      if (flags.has("bill-id") || flags.has("occurrence-date")) {
        if (input.direction !== "expense") throw new Error("A linked bill payment must be an expense.");
        if (!flags.has("category")) delete input.category;
        input.bill_id = uuid(get("bill-id"));
        input.occurrence_date = requireDate(get("occurrence-date"));
      }
      command = { kind, input }; break;
    }
    default: throw new Error("Unknown command.");
  }
  return { json, command };
}
