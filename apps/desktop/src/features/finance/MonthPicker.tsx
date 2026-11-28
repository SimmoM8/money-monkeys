import { shiftMonth } from "@money-monkeys/core";

type Props = { month: string; busy: boolean; onChange: (month: string) => void };

export default function MonthPicker({ month, busy, onChange }: Props) {
  return (
    <div className="month-field">
      <button type="button" className="secondary" aria-label="Previous month" disabled={busy || month === "0001-01"}
        onClick={() => onChange(shiftMonth(month, -1))}>‹</button>
      <label>Month <select aria-label="Month" disabled={busy} value={month.slice(5)} onChange={(e) => onChange(month.slice(0, 5) + e.target.value)}>
        {Array.from({ length: 12 }, (_, i) => {
          const value = String(i + 1).padStart(2, "0");
          const name = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 1)));
          return <option key={value} value={value}>{name}</option>;
        })}
      </select></label>
      <label>Year <input aria-label="Year" type="number" min="1" max="9999" step="1" disabled={busy} value={Number(month.slice(0, 4))}
        onChange={(e) => {
          const year = Number(e.target.value);
          if (Number.isInteger(year) && year >= 1 && year <= 9999) onChange(String(year).padStart(4, "0") + month.slice(4));
        }} /></label>
      <button type="button" className="secondary" aria-label="Next month" disabled={busy || month === "9999-12"}
        onClick={() => onChange(shiftMonth(month, 1))}>›</button>
    </div>
  );
}
