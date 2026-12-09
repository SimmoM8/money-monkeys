import { useState, type FormEvent } from "react";
import { CATALOG_FIELDS, catalogDraft, parseCatalog, categoryLabel, subscriptionTotals, buildDebtLedger, workspaceJudgements, EMPTY_WORKSPACE_EXTRAS, formatSek,
  type CatalogSection, type CatalogRow, type FinanceSnapshot, type FinanceRepository } from "@money-monkeys/core";
import CategorySelect from "./CategorySelect";

type Props = { section: CatalogSection; snapshot: FinanceSnapshot; repository: FinanceRepository; today: string;
  busy: boolean; initialId?:string|null; onDebts?:()=>void; run: (operation: () => Promise<void>) => Promise<boolean> };
const titles = { categories: "Categories", subscriptions: "Subscriptions & memberships", debts: "Debts", income: "Income sources" };

function Editor({ section, row, snapshot, today, busy, onSave, onClose }: Omit<Props, "repository" | "run" | "initialId" | "onDebts"> & {
  row: CatalogRow | undefined; onSave: (draft: ReturnType<typeof parseCatalog>) => Promise<boolean>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => catalogDraft(section, today, row));
  const [error, setError] = useState("");
  const change = (key: string, value: string) => setDraft((old) => ({ ...old, [key]: value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    try { if (await onSave(parseCatalog(section, draft, row))) onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid record."); }
  }
  return <form className="finance-form" onSubmit={(event) => void submit(event)}>
    <h3>{row ? "Edit record" : "Add record"}</h3>
    <fieldset disabled={busy}>
      {CATALOG_FIELDS[section].map((field) => field.key === "category"
        ? <CategorySelect key={field.key} categories={snapshot.categories} value={draft[field.key] ?? ""} onChange={(value) => change(field.key, value)} />
        : <label key={field.key}>{field.label}{field.options
          ? <select value={draft[field.key] ?? ""} onChange={(e) => change(field.key, e.target.value)}>{field.options.map((value) => <option key={value} value={value}>{value==="awaiting_notice"?"Date unknown · awaiting invoice":value||"Needs review / not set"}</option>)}</select>
          : field.key === "notes" ? <textarea value={draft[field.key] ?? ""} onChange={(e) => change(field.key, e.target.value)} />
          : <input required={!field.optional} type={["renewal","next-date","notice-by"].includes(field.key) ? "date" : "text"} inputMode={field.numeric ? "decimal" : "text"} value={draft[field.key] ?? ""} onChange={(e) => change(field.key, e.target.value)} />}</label>)}
      {row && "key" in row && <p className="muted">Assignment key: {row.key} (does not change when renamed).</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="submit">Save</button><button type="button" className="secondary" onClick={onClose}>Cancel</button></div>
    </fieldset>
  </form>;
}

export default function CatalogScreen({ section, snapshot, repository, today, busy, run, initialId, onDebts }: Props) {
  const [editor, setEditor] = useState<CatalogRow | "new" | null>(()=>section==="debts"&&initialId?snapshot.debts.find(d=>d.id===initialId)??null:null);
  const rows = snapshot[section];
  const subs = subscriptionTotals(snapshot.subscriptions);
  const debts = section==="debts"?buildDebtLedger(snapshot,workspaceJudgements({...EMPTY_WORKSPACE_EXTRAS,plans:snapshot.workspacePlans??[]},today.slice(0,7)),today):null;
  return <section>
    <div className="section-heading"><div><h2>{titles[section]}</h2><p className="muted">{section === "categories" ? "Rename labels without changing historical assignments. Kind is a usage hint." : "Planned commitments, separate from actual cash flow."}</p></div>
      <button disabled={busy} onClick={() => setEditor("new")}>Add {section === "categories" ? "category" : section === "subscriptions" ? "subscription" : section === "income" ? "income source" : "debt"}</button></div>
    {section === "subscriptions" && <div className="summary-grid"><div><p>Monthly equivalent</p><strong>{formatSek(subs.monthlyOre)}</strong></div><div><p>Annual cost</p><strong>{formatSek(subs.yearlyOre)}</strong></div></div>}
    {section === "debts" && debts && <div className="summary-grid"><div><p>Ledger total owed</p><strong>{formatSek(debts.totals.owedOre)}</strong><button className="secondary" onClick={onDebts}>Open Debts ledger</button></div></div>}
    {editor && <Editor key={editor === "new" ? "new" : editor.id} section={section} row={editor === "new" ? undefined : editor}
      snapshot={snapshot} today={today} busy={busy} onClose={() => setEditor(null)}
      onSave={(write) => run(async () => { await repository.saveCatalog(write, editor === "new" ? undefined : editor); })} />}
    {!rows.length && <p className="empty">No records yet.</p>}
    <div className="record-list">{rows.map((row) => <article className="record" key={row.id}>
      <div>{"key" in row ? <><h3>{row.name}</h3><p className="muted">{row.kind} · Key: {row.key}</p></>
        : "billing_cycle" in row ? <><h3>{row.name}</h3><p>{formatSek(row.amount_ore)} / {row.billing_cycle === "monthly" ? "month" : "year"}</p><p className="muted">Renewal {row.next_renewal} · {categoryLabel(snapshot.categories, row.category)} · {row.status}</p></>
        : "pay_day" in row ? <><h3>{row.name}</h3><p>{formatSek(row.amount_ore)} / month</p><p className="muted">Pay day {row.pay_day} · {categoryLabel(snapshot.categories, row.category)} · {row.active ? "Active" : "Inactive"}</p></>
        : <><h3>{row.creditor}</h3><p>{formatSek(row.remaining_balance_ore)} remaining of {formatSek(row.original_amount_ore)}</p><p className="muted">{row.status??"active"} · {row.instalment_amount_ore===null?"No recorded instalment":formatSek(row.instalment_amount_ore)+" / month"}</p>{row.notes && <p>{row.notes}</p>}</>}</div>
      <div className="actions"><button className="secondary" disabled={busy} onClick={() => setEditor(row)}>Edit</button>
        {!("key" in row) && <button className="secondary danger" disabled={busy} onClick={() => {
          if (window.confirm("Delete this planned record? Actual transactions are not changed.")) void run(() => repository.deleteCatalog("billing_cycle" in row ? "subscriptions" : "pay_day" in row ? "income" : "debts", row));
        }}>Delete</button>}</div>
    </article>)}</div>
  </section>;
}
