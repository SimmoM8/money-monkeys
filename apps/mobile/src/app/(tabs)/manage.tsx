import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { CATALOG_FIELDS, catalogDraft, parseCatalog, categoryLabel, subscriptionTotals, debtTotals, payoffMonths, formatSek,
  type CatalogSection, type CatalogRow } from "@money-monkeys/core";
import { Button, Card, ErrorText, Field, Loading, Page, useUI } from "../../components/ui";
import { useFinance } from "../../features/finance/finance";
import CategoryPicker from "../../features/finance/CategoryPicker";

const titles = { categories: "Categories", subscriptions: "Subscriptions", debts: "Debts", income: "Income sources" };

function Editor({ section, row, close }: { section: CatalogSection; row: CatalogRow | undefined; close: () => void }) {
 const {styles}=useUI();
  const { snapshot, repository, today, disabled, run } = useFinance();
  const [draft, setDraft] = useState(() => catalogDraft(section, today, row));
  const [error, setError] = useState("");
  const change = (key: string, value: string) => setDraft((old) => ({ ...old, [key]: value }));
  async function save() {
    setError("");
    try {
      const write = parseCatalog(section, draft, row);
      if (await run(async () => { await repository.saveCatalog(write, row); })) close();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid record."); }
  }
  return <Card><Text style={styles.heading}>{row ? "Edit" : "Add"} record</Text>
    {CATALOG_FIELDS[section].map((field) => field.key === "category"
      ? <CategoryPicker key={field.key} categories={snapshot?.categories ?? []} value={draft[field.key] ?? ""} disabled={disabled} onChange={(value) => change(field.key, value)} />
      : field.options ? <View key={field.key} style={{ gap: 5 }}><Text style={styles.label}>{field.label}</Text><View style={styles.row}>
        {field.options.map((value) => <Button key={value} title={value} secondary={draft[field.key] !== value} disabled={disabled} onPress={() => change(field.key, value)} />)}
      </View></View>
      : <Field key={field.key} label={field.label} value={draft[field.key] ?? ""} onChangeText={(value) => change(field.key, value)}
        keyboardType={field.numeric ? "decimal-pad" : "default"} editable={!disabled} multiline={field.key === "notes"} />)}
    {row && "key" in row && <Text style={styles.muted}>Assignment key: {row.key}</Text>}
    <ErrorText message={error} /><Button title="Save" disabled={disabled} onPress={() => void save()} /><Button title="Cancel" secondary onPress={close} disabled={disabled} />
  </Card>;
}

export default function Manage() {
 const {styles}=useUI();
  const { snapshot, repository, busy, disabled, error, refresh, run } = useFinance();
  const [section, setSection] = useState<CatalogSection>("categories");
  const [editor, setEditor] = useState<CatalogRow | "new" | null>(null);
  const rows = snapshot?.[section] ?? [];
  const subs = subscriptionTotals(snapshot?.subscriptions ?? []);
  const debts = debtTotals(snapshot?.debts ?? []);
  return <Page refresh={() => void refresh()} refreshing={busy}>
    <Text style={styles.title}>Manage finances</Text><ErrorText message={error} />
    <View style={styles.row}>{(["categories", "subscriptions", "debts", "income"] as const).map((value) =>
      <Button key={value} title={titles[value]} secondary={section !== value} disabled={busy} onPress={() => { setSection(value); setEditor(null); }} />)}</View>
    {!snapshot && busy && <Loading />}
    {snapshot && <>
      {section === "subscriptions" && <Card><Text style={styles.muted}>Active monthly equivalent</Text><Text style={styles.amount}>{formatSek(subs.monthlyOre)}</Text><Text style={styles.muted}>Annual cost</Text><Text style={styles.amount}>{formatSek(subs.yearlyOre)}</Text></Card>}
      {section === "debts" && <Card><Text style={styles.muted}>Total owed</Text><Text style={styles.amount}>{formatSek(debts.owedOre)}</Text><Text style={styles.text}>Monthly instalments: {formatSek(debts.monthlyOre)}</Text><Text style={styles.text}>Estimated months: {debts.payoffMonths}</Text><Text style={styles.muted}>Fixed payments, no interest or fees. Update balances manually.</Text></Card>}
      <Button title="Add record" disabled={disabled} onPress={() => setEditor("new")} />
      {editor && <Editor key={section + (editor === "new" ? "new" : editor.id)} section={section} row={editor === "new" ? undefined : editor} close={() => setEditor(null)} />}
      {!rows.length && <Text style={styles.muted}>No records yet.</Text>}
      {rows.map((row) => <Card key={row.id}>
        {"kind" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.muted}>{row.kind} · {row.key}</Text></>
          : "billing_cycle" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.text}>{formatSek(row.amount_ore)} / {row.billing_cycle === "monthly" ? "month" : "year"}</Text><Text style={styles.muted}>{row.next_renewal} · {categoryLabel(snapshot.categories, row.category)} · {row.status}</Text></>
          : "pay_day" in row ? <><Text style={styles.heading}>{row.name}</Text><Text style={styles.text}>{formatSek(row.amount_ore)} / month</Text><Text style={styles.muted}>Pay day {row.pay_day} · {categoryLabel(snapshot.categories, row.category)} · {row.active ? "Active" : "Inactive"}</Text></>
          : <><Text style={styles.heading}>{row.creditor}</Text><Text style={styles.text}>{formatSek(row.remaining_balance_ore)} of {formatSek(row.original_amount_ore)}</Text><Text style={styles.muted}>{formatSek(row.instalment_amount_ore)} / month · Day {row.due_day} · {payoffMonths(row)} months</Text>{row.notes && <Text style={styles.text}>{row.notes}</Text>}</>}
        <Button title="Edit" secondary disabled={disabled} onPress={() => setEditor(row)} />
        {!("kind" in row) && <Button title="Delete" secondary disabled={disabled} onPress={() => Alert.alert("Delete record?", "Actual transactions are unchanged.", [
          { text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => void run(() => repository.deleteCatalog("billing_cycle" in row ? "subscriptions" : "pay_day" in row ? "income" : "debts", row)) },
        ])} />}
      </Card>)}
    </>}
    <Button title="Refresh" secondary disabled={busy} onPress={() => void refresh()} />
  </Page>;
}
