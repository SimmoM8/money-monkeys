import type { Category, Subscription, Debt, IncomeSource, DebtInsert, DebtUpdate } from "./database";
import type { MoneyMonkeysClient } from "./supabase";
import type { CatalogSnapshot, CatalogWrite, CatalogRow } from "./catalog";

const PAGE_SIZE = 200;
function debtUpdate(input:DebtInsert):DebtUpdate {
  const {id,user_id,created_at,updated_at,metadata,...fields}=input;
  return fields;
}
export function createCatalogRepository(client: MoneyMonkeysClient, userId: string) {
  async function loadCatalog(): Promise<CatalogSnapshot> {
    async function pages<T>(fetch: (offset: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
      const rows: T[] = [];
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await fetch(offset);
        if (error || !data) throw new Error("Could not load managed finances. Check the v1.2 migration.");
        rows.push(...data);
        if (data.length < PAGE_SIZE) return rows;
      }
    }
    const [categories, subscriptions, debts, income] = await Promise.all([
      pages<Category>((offset) => client.from("categories").select("*").eq("user_id", userId).order("id").range(offset, offset + PAGE_SIZE - 1)),
      pages<Subscription>((offset) => client.from("subscriptions").select("*").eq("user_id", userId).order("id").range(offset, offset + PAGE_SIZE - 1)),
      pages<Debt>((offset) => client.from("debts").select("*").eq("user_id", userId).order("id").range(offset, offset + PAGE_SIZE - 1)),
      pages<IncomeSource>((offset) => client.from("income_sources").select("*").eq("user_id", userId).order("id").range(offset, offset + PAGE_SIZE - 1)),
    ]);
    return { income: income.sort((a,b) => a.pay_day - b.pay_day || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), categories: categories.sort((a,b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)),
      subscriptions: subscriptions.sort((a,b) => a.next_renewal.localeCompare(b.next_renewal) || a.id.localeCompare(b.id)),
      debts: debts.sort((a,b) => a.creditor.localeCompare(b.creditor) || a.id.localeCompare(b.id)) };
  }

  async function saveCatalog(write: CatalogWrite, existing?: CatalogRow): Promise<string> {
    const target = existing;
    if (target && target.user_id !== userId) throw new Error("Catalog record not found.");
    const { section, input } = write;
    const result = await (section === "income"
      ? target ? client.from("income_sources").update({ name: input.name, amount_ore: input.amount_ore, pay_day: input.pay_day, category: input.category, active: input.active, frequency: input.frequency??"monthly", expected_date: input.expected_date??null, uncertain: input.uncertain??false, max_amount_ore: input.max_amount_ore??null, first_payment_on: input.first_payment_on??null })
        .eq("user_id", userId).eq("id", target.id).eq("updated_at", target.updated_at).select("id")
        : client.from("income_sources").insert({ ...input, user_id: userId }).select("id")
      : section === "categories"
      ? target ? client.from("categories").update({ name: input.name, kind: input.kind })
        .eq("user_id", userId).eq("id", target.id).eq("updated_at", target.updated_at).select("id")
        : client.from("categories").insert({ key: input.key, name: input.name, kind: input.kind, user_id: userId }).select("id")
      : section === "subscriptions"
        ? target ? client.from("subscriptions").update({ name: input.name, amount_ore: input.amount_ore,
          billing_cycle: input.billing_cycle, next_renewal: input.next_renewal, category: input.category, status: input.status })
          .eq("user_id", userId).eq("id", target.id).eq("updated_at", target.updated_at).select("id")
          : client.from("subscriptions").insert({ ...input, user_id: userId }).select("id")
        : target ? client.from("debts").update(debtUpdate(input)).eq("user_id", userId).eq("id", target.id).eq("updated_at", target.updated_at).select("id")
          : client.from("debts").insert({ ...input, user_id: userId }).select("id"));
    if (result.error) throw new Error("Could not save catalog record. Check category keys and values.");
    if (result.data?.length !== 1 || !result.data[0]) throw new Error("Catalog record changed elsewhere. Refresh and retry.");
    return result.data[0].id;
  }
  async function deleteCatalog(section: "subscriptions" | "debts" | "income", row: Subscription | Debt | IncomeSource): Promise<void> {
    const { data, error } = await client.from(section === "income" ? "income_sources" : section).delete().eq("user_id", userId)
      .eq("id", row.id).eq("updated_at", row.updated_at).select("id");
    if (error || data?.length !== 1) throw new Error("Could not delete catalog record. Refresh and retry.");
  }
  return { loadCatalog, saveCatalog, deleteCatalog };
}
