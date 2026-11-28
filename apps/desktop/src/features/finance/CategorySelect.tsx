import type { Category } from "@money-monkeys/core";

export default function CategorySelect({ categories, value, onChange }: { categories: readonly Category[]; value: string; onChange: (value: string) => void }) {
  return <label>Category<select value={value} onChange={(event) => onChange(event.target.value)} required>
    {!categories.some((row) => row.key === value) && <option value={value}>{value}</option>}
    {categories.map((row) => <option key={row.id} value={row.key}>{row.name} ({row.kind})</option>)}
  </select></label>;
}
