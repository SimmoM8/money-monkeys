import { useState, type KeyboardEvent } from "react";
import {
  formatSek,
  groupInScope,
  sumOre,
  type SpendingGroup,
  type SpendingScope,
  type WorkspaceDebt,
  type ExpectedVsActualSummary,
  type Rolling12MonthBalance,
  type WorkspaceForecast,
  type SavingsTrajectoryPoint,
  type workspaceSpending,
} from "@money-monkeys/core";

export const COLORS = ["#1f2f8f", "#3a52c4", "#5b6fd6", "#7b8ae0", "#c6cef0"];
export const whole = (ore: number) =>
  new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(ore / 100).replace(/-/g, "−") + " kr";
export const dateLabel = (date: string, month: "short" | "long" = "short") =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month, timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
export const monthLabel = (date: string, month: "short" | "long" = "long") =>
  new Intl.DateTimeFormat("en-GB", { month, timeZone: "UTC" }).format(new Date(date.slice(0, 7) + "-01T00:00:00Z"));
export const money = (ore: number | null) => (ore === null ? "—" : formatSek(ore));
export const signed = (ore: number) => (ore > 0 ? "+" + formatSek(ore) : formatSek(ore));
const day = (date: string) => Date.parse(date + "T00:00:00Z") / 86400000;

function scale(min: number, max: number) {
  const span = Math.max(100, Math.max(0, max) - Math.min(0, min));
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= span / 4) ?? 10 * power;
  const lo = Math.floor(Math.min(0, min) / step) * step;
  const hi = Math.ceil(Math.max(0, max) / step) * step || step;
  return { lo, hi, step };
}

function activate(e: KeyboardEvent<SVGGElement>, action: () => void) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    action();
  }
}

type TipItem = { name: string; amountOre: number };
type Tip = {
  x: number;
  y: number;
  label: string;
  value?: string;
  deltaOre?: number;
  balanceOre?: number;
  items?: TipItem[];
};

function Tooltip({ tip, height }: { tip: Tip | null; height: number }) {
  if (!tip) return null;
  const leftPct = Math.max(15, Math.min(85, tip.x / 9));
  const topPct = Math.max(16, Math.min(84, (tip.y / height) * 100));
  const rich = tip.deltaOre !== undefined || tip.balanceOre !== undefined || (tip.items && tip.items.length > 0);
  return (
    <div className={"rd-tip" + (rich ? " rd-tip-rich" : "")} style={{ left: leftPct + "%", top: topPct + "%" }}>
      <b>{tip.label}</b>
      {tip.items && tip.items.length > 0 && (
        <div className="rd-tip-items">
          {tip.items.slice(0, 5).map((item, idx) => (
            <div key={idx} className="rd-tip-row">
              <span>{item.name}</span>
              <em className={item.amountOre > 0 ? "rd-tip-pos" : ""}>{signed(item.amountOre)}</em>
            </div>
          ))}
          {tip.items.length > 5 && <small className="rd-tip-more">+{tip.items.length - 5} more movements</small>}
        </div>
      )}
      {tip.deltaOre !== undefined && (
        <div className="rd-tip-row rd-tip-delta">
          <span>{tip.items && tip.items.length > 1 ? "Day net" : "Movement"}</span>
          <em className={tip.deltaOre > 0 ? "rd-tip-pos" : tip.deltaOre < 0 ? "rd-tip-neg" : ""}>{signed(tip.deltaOre)}</em>
        </div>
      )}
      {tip.balanceOre !== undefined && (
        <div className="rd-tip-row rd-tip-bal">
          <span>Balance after</span>
          <em className={tip.balanceOre < 0 ? "rd-tip-neg" : ""}>{formatSek(tip.balanceOre)}</em>
        </div>
      )}
      {!rich && tip.value && <span>{tip.value}</span>}
    </div>
  );
}

export function StepChart({
  data,
  today,
  through,
  home,
  csn,
  onSelect,
}: {
  data: WorkspaceForecast;
  today: string;
  through: string;
  home?: boolean;
  csn: boolean;
  onSelect: (id: string) => void;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  if (data.cashOre === null) {
    return <div className="rd-empty-chart">No verified cash balance. Open Banks & accounts or set a balance.</div>;
  }
  const height = home ? 250 : 330;
  const top = 22;
  const bottom = height - 45;
  const left = 64;
  const right = 880;
  const byDay = new Map<string, typeof data.points>();
  for (const p of data.points) {
    const entries = byDay.get(p.date) ?? [];
    entries.push(p);
    byDay.set(p.date, entries);
  }
  const points = [
    {
      date: today,
      afterOre: data.cashOre,
      id: "",
      name: "Cash now",
      amountOre: 0,
      entries: [] as typeof data.points,
    },
    ...[...byDay.values()].map((entries) => {
      const last = entries.at(-1)!;
      const dayDeltaOre = sumOre(entries.map((e) => e.amountOre));
      return {
        ...last,
        amountOre: dayDeltaOre,
        name: entries.length === 1 ? last.name : entries.length + " movements on " + dateLabel(last.date),
        afterOre: last.afterOre ?? 0,
        entries,
      };
    }),
  ];
  const values = points.map((p) => p.afterOre);
  const { lo, hi, step } = scale(Math.min(...values), Math.max(...values));
  const x = (date: string) =>
    left + 35 + (Math.max(0, day(date) - day(today)) / Math.max(1, day(through) - day(today))) * (right - left - 52);
  const startX = left + 7;
  const y = (value: number) => bottom - ((value - lo) / (hi - lo)) * (bottom - top);
  let path = "M" + startX + " " + y(data.cashOre);
  points.slice(1).forEach((p) => {
    path += " H" + x(p.date) + " V" + y(p.afterOre);
  });
  path += " H" + right;
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const days = Math.max(1, day(through) - day(today));
  const dates = Array.from({ length: Math.min(7, days + 1) }, (_, i) =>
    new Date((day(today) + Math.round((i * days) / Math.min(6, days))) * 86400000).toISOString().slice(0, 10),
  );

  function buildTip(p: (typeof points)[number], xx: number, yy: number): Tip {
    if (!p.id) {
      return {
        x: xx,
        y: yy,
        label: "Cash now · " + dateLabel(today),
        balanceOre: p.afterOre,
      };
    }
    if (p.entries.length > 1) {
      return {
        x: xx,
        y: yy,
        label: dateLabel(p.date) + " · " + p.entries.length + " movements",
        items: p.entries.map((e) => ({ name: e.name, amountOre: e.amountOre })),
        deltaOre: p.amountOre,
        balanceOre: p.afterOre,
      };
    }
    return {
      x: xx,
      y: yy,
      label: p.name + " · " + dateLabel(p.date),
      deltaOre: p.amountOre,
      balanceOre: p.afterOre,
    };
  }

  return (
    <>
      <div className="rd-chart">
        <svg viewBox={`0 0 900 ${height}`} aria-label="Projected cash after each scheduled payment">
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                stroke={v === 0 ? "#c9cdd6" : "#eef0f3"}
                strokeDasharray={v === 0 ? "3 5" : undefined}
              />
              <text x={left - 11} y={y(v) + 4} textAnchor="end">
                {whole(v).replace(" kr", "")}
              </text>
            </g>
          ))}
          {dates.map((d) => (
            <text key={d} x={x(d)} y={bottom + 31} textAnchor="middle">
              {dateLabel(d)}
            </text>
          ))}
          {data.payday && (
            <g>
              <line x1={x(data.payday)} x2={x(data.payday)} y1={top} y2={bottom} stroke="#c9cdd6" strokeDasharray="3 4" />
              <text x={x(data.payday)} y={top - 7} textAnchor="middle">
                Payday
              </text>
            </g>
          )}
          <path d={path} stroke="#0f1115" strokeWidth="2.6" strokeLinejoin="round" fill="none" />
          {points.map((p, i) => {
            const xx = i === 0 ? startX : x(p.date);
            const yy = y(p.afterOre);
            const positive = p.amountOre > 0;
            const ink = positive ? "#0f8a5f" : p.afterOre < 0 ? "#d23f31" : "#0f1115";
            const summary = p.id
              ? p.name + " · " + signed(p.amountOre) + " · Balance " + formatSek(p.afterOre)
              : p.name + " · " + formatSek(p.afterOre);
            return (
              <g
                key={p.id || "start"}
                className="rd-chart-point"
                tabIndex={p.id ? 0 : undefined}
                role={p.id ? "button" : undefined}
                aria-label={summary}
                onMouseEnter={() => setTip(buildTip(p, xx, yy))}
                onMouseLeave={() => setTip(null)}
                onFocus={() => setTip(buildTip(p, xx, yy))}
                onBlur={() => setTip(null)}
                onClick={() => p.id && onSelect(p.id)}
                onKeyDown={(e) => activate(e, () => p.id && onSelect(p.id))}
              >
                <title>{summary}</title>
                <circle cx={xx} cy={yy} r={13} fill="transparent" />
                <circle cx={xx} cy={yy} r={5} fill={positive ? ink : "#fff"} stroke={ink} strokeWidth="2.5" />
                {i === 0 && (
                  <text x={xx + 12} y={yy - 11} fontWeight="600">
                    {whole(p.afterOre)} today
                  </text>
                )}
              </g>
            );
          })}
          <text
            x={right - 3}
            y={y(data.endOre ?? data.cashOre) + (data.endOre !== null && data.endOre < 0 ? 22 : -12)}
            textAnchor="end"
            fontWeight="600"
          >
            {whole(data.endOre ?? data.cashOre)} {home && data.payday ? "after payday" : "on " + dateLabel(through)}
          </text>
        </svg>
        <Tooltip tip={tip} height={height} />
        {csn && data.scenarios.csn.count > 0 && (
          <div className="rd-callout">
            CSN catch-up · {money(data.scenarios.csn.minOre)} – {money(data.scenarios.csn.maxOre)}
            <small>Shown separately to preserve the chart scale.</small>
          </div>
        )}
      </div>
      <div className="rd-legend rd-legend-key" aria-label="Chart reference key">
        <span>
          <i className="rd-key-line" />
          {home ? "Cash after each payment" : "Expected balance"}
        </span>
        <span>
          <i className="rd-key-dot rd-key-income" />
          Income
        </span>
        <span>
          <i className="rd-key-dot rd-key-out" />
          Outgoing
        </span>
        <span>
          <i className="rd-key-dot rd-key-neg" />
          Negative balance
        </span>
        <span>
          <i className="rd-key-payday" />
          Payday
        </span>
        <span>
          <i className="rd-key-zero" />
          Zero line
        </span>
      </div>
    </>
  );
}

export function Legend({ labels, colors = COLORS }: { labels: readonly string[]; colors?: readonly string[] }) {
  return (
    <div className="rd-legend">
      {labels.map((label, i) => (
        <span key={label}>
          <i style={{ background: colors[i % colors.length], height: 9, width: 9 }} />
          {label}
        </span>
      ))}
    </div>
  );
}

type Month = ReturnType<typeof workspaceSpending>;

export function SpendingChart({
  months,
  selected,
  current,
  onSelect,
  scope = "all",
  activeGroup = null,
  activeCat = null,
}: {
  months: Month[];
  selected: string;
  current: string;
  onSelect: (month: string) => void;
  scope?: SpendingScope;
  activeGroup?: SpendingGroup | null;
  activeCat?: string | null;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  const height = 300;
  const left = 64;
  const right = 880;
  const bottom = 246;
  const top = 18;
  const slot = (right - left) / Math.max(months.length, 1);

  const allGroupNames = months[0]?.groups.map((g) => g.name) ?? [];
  const colorForGroup = (name: SpendingGroup) => {
    const idx = allGroupNames.indexOf(name);
    return COLORS[idx >= 0 ? idx % COLORS.length : 0]!;
  };

  const series = months.map((m) => {
    if (activeCat) {
      const match = m.cats.find((c) => c.key === activeCat);
      const amountOre = match?.amountOre ?? 0;
      const groupName = match?.group ?? "Everyday";
      return {
        month: m.month,
        totalOre: amountOre,
        segments: amountOre !== 0 ? [{ name: match?.label ?? activeCat, amountOre, color: colorForGroup(groupName) }] : [],
      };
    }
    const groups = m.groups.filter((g) =>
      activeGroup ? g.name === activeGroup : groupInScope(g.name, scope),
    );
    const totalOre = sumOre(groups.map((g) => g.amountOre));
    return {
      month: m.month,
      totalOre,
      segments: groups.map((g) => ({ name: g.name, amountOre: g.amountOre, color: colorForGroup(g.name) })),
    };
  });

  const max = Math.max(100, ...series.map((s) => s.segments.reduce((n, seg) => n + Math.max(0, seg.amountOre), 0)));
  const min = Math.min(0, ...series.map((s) => s.segments.reduce((n, seg) => n + Math.min(0, seg.amountOre), 0)));
  const { lo, hi, step } = scale(min, max);
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);

  const legendItems: { label: string; color: string }[] = activeCat
    ? [{
        label: months.flatMap((m) => m.cats).find((c) => c.key === activeCat)?.label ?? activeCat,
        color: colorForGroup(months.flatMap((m) => m.cats).find((c) => c.key === activeCat)?.group ?? "Everyday"),
      }]
    : allGroupNames
        .filter((name) => (activeGroup ? name === activeGroup : groupInScope(name, scope)))
        .map((name) => ({ label: name, color: colorForGroup(name) }));

  return (
    <>
      <div className="rd-chart">
        <svg viewBox="0 0 900 300" aria-label="Monthly outflows by spending group">
          {Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step).map((v) => (
            <g key={v}>
              <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="#eef0f3" />
              <text x={left - 12} y={y(v) + 4} textAnchor="end">
                {whole(v).replace(" kr", "")}
              </text>
            </g>
          ))}
          {series.map((s, i) => {
            const cx = left + slot * (i + 0.5);
            let acc = 0;
            let negative = 0;
            return (
              <g
                key={s.month}
                role="button"
                tabIndex={0}
                aria-label={monthLabel(s.month) + " " + formatSek(s.totalOre)}
                onClick={() => onSelect(s.month)}
                onKeyDown={(e) => activate(e, () => onSelect(s.month))}
                className="rd-chart-point"
              >
                <rect x={cx - slot / 2} y={top} width={slot} height={bottom - top + 42} fill="transparent" />
                {s.segments.map((seg) => {
                  const v = seg.amountOre;
                  const yy = v >= 0 ? y(acc + v) : y(negative);
                  const h = v >= 0 ? y(acc) - yy : y(negative + v) - yy;
                  if (v >= 0) acc += v;
                  else negative += v;
                  return (
                    v !== 0 && (
                      <rect
                        key={seg.name}
                        x={cx - 27}
                        y={yy}
                        width={54}
                        height={Math.max(0, h - 2)}
                        rx={2}
                        fill={seg.color}
                        opacity={s.month === selected ? 1 : 0.38}
                        onMouseEnter={() =>
                          setTip({ x: cx, y: yy, label: monthLabel(s.month) + " · " + seg.name, value: formatSek(seg.amountOre) })
                        }
                        onMouseLeave={() => setTip(null)}
                      >
                        <title>
                          {seg.name}: {formatSek(seg.amountOre)}
                        </title>
                      </rect>
                    )
                  );
                })}
                <text x={cx} y={y(acc) - 9} textAnchor="middle">
                  {whole(s.totalOre).replace(" kr", "")}
                </text>
                <text x={cx} y={bottom + 30} textAnchor="middle">
                  {monthLabel(s.month, "short")}
                  {s.month === current ? " so far" : ""}
                </text>
                {s.month === selected && <rect x={cx - 30} y={bottom + 40} width={60} height={3} rx={2} fill="#0f1115" />}
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} height={height} />
      </div>
      <Legend labels={legendItems.map((i) => i.label)} colors={legendItems.map((i) => i.color)} />
    </>
  );
}

export function DebtChart({ rows, onSelect }: { rows: WorkspaceDebt[]; onSelect: (id: string) => void }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const left = 210;
  const right = 760;
  const rowHeight = 29;
  const top = 14;
  const height = Math.max(95, top + rows.length * rowHeight + 36);
  const max = Math.max(100, ...rows.map((d) => d.remainingOre + d.paidOre));
  const { hi, step } = scale(0, max);
  const x = (v: number) => left + (v / hi) * (right - left);
  return (
    <>
      <div className="rd-chart">
        <svg viewBox={`0 0 900 ${height}`} aria-label="Debts: outstanding, due this month and paid">
          {Array.from({ length: Math.round(hi / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={x(v)} x2={x(v)} y1={top - 4} y2={height - 28} stroke="#eef0f3" />
              <text x={x(v)} y={height - 8} textAnchor="middle">
                {whole(v).replace(" kr", "")}
              </text>
            </g>
          ))}
          {rows.map((d, i) => {
            const cy = top + i * rowHeight + rowHeight / 2;
            return (
              <g
                key={d.id}
                role="button"
                tabIndex={0}
                aria-label={d.name + " " + formatSek(d.remainingOre)}
                className="rd-chart-point"
                onClick={() => onSelect(d.id)}
                onKeyDown={(e) => activate(e, () => onSelect(d.id))}
                onMouseEnter={() =>
                  setTip({
                    x: left + 60,
                    y: cy,
                    label: d.name,
                    value: formatSek(d.remainingOre) + " left · " + formatSek(d.dueOre) + " due",
                  })
                }
                onMouseLeave={() => setTip(null)}
              >
                <rect x={0} y={cy - rowHeight / 2} width={900} height={rowHeight} fill="transparent" />
                <text x={left - 15} y={cy + 4} textAnchor="end" fontSize={d.name.length > 28 ? 10 : 12}>
                  {d.name}
                </text>
                <rect x={left} y={cy - 7} width={x(d.remainingOre) - left} height={14} rx={4} fill={COLORS[4]} />
                <rect x={left} y={cy - 7} width={x(d.dueOre) - left} height={14} rx={4} fill={COLORS[0]} />
                {d.paidOre > 0 && (
                  <rect
                    x={x(d.remainingOre)}
                    y={cy - 7}
                    width={x(d.remainingOre + d.paidOre) - x(d.remainingOre)}
                    height={14}
                    rx={4}
                    fill="#0f8a5f"
                    opacity=".55"
                  />
                )}
                <text x={x(d.remainingOre + d.paidOre) + 9} y={cy + 4}>
                  {formatSek(d.remainingOre)}
                </text>
                <title>
                  {d.name}: {formatSek(d.remainingOre)}
                </title>
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} height={height} />
      </div>
      <div className="rd-legend">
        <span>
          <i style={{ background: COLORS[4] }} />
          Still owed
        </span>
        <span>
          <i style={{ background: COLORS[0] }} />
          Due this month
        </span>
        <span>
          <i style={{ background: "#0f8a5f" }} />
          Paid so far
        </span>
      </div>
    </>
  );
}

export function RollingBalanceChart({
  data,
  selectedMonth,
  onSelect,
}: {
  data: Rolling12MonthBalance;
  selectedMonth: string | null;
  onSelect: (yearMonth: string) => void;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  if (data.startBalanceOre === null) {
    return <div className="rd-empty-chart">No verified cash balance yet. Set or sync a balance to anchor the 12-month rolling balance.</div>;
  }

  const height = 320;
  const top = 26;
  const bottom = 266;
  const left = 68;
  const right = 880;
  const slot = (right - left) / Math.max(data.months.length, 1);

  const allBalances = [
    data.startBalanceOre,
    ...data.months.map((m) => m.endBalanceOre ?? data.startBalanceOre!),
  ];
  const { lo, hi, step } = scale(Math.min(...allBalances), Math.max(...allBalances));
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const cx = (i: number) => left + slot * (i + 0.5);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);

  const pts = data.months.map((m, i) => ({
    m,
    x: cx(i),
    y: y(m.endBalanceOre ?? data.startBalanceOre!),
  }));

  const linePath = pts.length
    ? "M" + left + " " + y(data.startBalanceOre) + pts.map((p) => " L" + p.x + " " + p.y).join("")
    : "";
  const zeroY = y(0);

  return (
    <>
      <div className="rd-chart">
        <svg viewBox={`0 0 900 ${height}`} aria-label="12-month expected rolling account balance">
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                stroke={v === 0 ? "#b4bac6" : "#eef0f3"}
                strokeDasharray={v === 0 ? "3 5" : undefined}
              />
              <text x={left - 11} y={y(v) + 4} textAnchor="end">
                {whole(v).replace(" kr", "")}
              </text>
            </g>
          ))}
          {pts.length > 0 && (
            <path
              d={`${linePath} L${pts.at(-1)!.x} ${zeroY} L${left} ${zeroY} Z`}
              fill="#1f2f8f"
              opacity="0.06"
            />
          )}
          <path d={linePath} stroke="#0f1115" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" fill="none" />
          {pts.map(({ m, x: px, y: py }) => {
            const isSelected = selectedMonth === m.yearMonth;
            const end = m.endBalanceOre ?? 0;
            const ink = !m.recorded ? "#b4bac6" : end < 0 ? "#d23f31" : "#0f8a5f";
            const label = monthLabel(m.yearMonth, "short") + " " + m.yearMonth.slice(0, 4);
            const tipPayload: Tip = m.recorded
              ? {
                  x: px,
                  y: py,
                  label,
                  items: [
                    { name: "Start balance", amountOre: m.startBalanceOre ?? 0 },
                    { name: "Expected in", amountOre: m.expectedInOre ?? 0 },
                    { name: "Expected spending (excludes savings)", amountOre: -(m.expectedOutOre ?? 0) },
                    ...(m.source === "budget" ? [{ name: "Savings set aside (still in account)", amountOre: m.plannedSavingsOre }] : []),
                  ],
                  deltaOre: m.netOre ?? 0,
                  balanceOre: end,
                }
              : {
                  x: px,
                  y: py,
                  label: label + " · Not recorded yet",
                  balanceOre: end,
                };
            return (
              <g
                key={m.yearMonth}
                className="rd-chart-point"
                role="button"
                tabIndex={0}
                aria-label={label + (m.recorded ? " · End balance " + formatSek(end) : " · Plan not recorded")}
                onMouseEnter={() => setTip(tipPayload)}
                onMouseLeave={() => setTip(null)}
                onFocus={() => setTip(tipPayload)}
                onBlur={() => setTip(null)}
                onClick={() => onSelect(m.yearMonth)}
                onKeyDown={(e) => activate(e, () => onSelect(m.yearMonth))}
              >
                <rect x={px - slot / 2} y={top} width={slot} height={bottom - top + 36} fill="transparent" />
                {isSelected && <line x1={px} x2={px} y1={top} y2={bottom} stroke="#dfe2e8" strokeWidth="1.5" />}
                <circle
                  cx={px}
                  cy={py}
                  r={isSelected ? 7 : 5}
                  fill={m.recorded && end >= 0 ? ink : "#fff"}
                  stroke={ink}
                  strokeWidth={isSelected ? 3 : 2.5}
                  strokeDasharray={!m.recorded ? "2 2" : undefined}
                />
                <text x={px} y={bottom + 24} textAnchor="middle" fontWeight={isSelected ? "600" : undefined}>
                  {monthLabel(m.yearMonth, "short")}
                </text>
                {m.yearMonth.endsWith("-01") && (
                  <text x={px} y={bottom + 39} textAnchor="middle" fontSize="10.5">
                    {m.yearMonth.slice(0, 4)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} height={height} />
      </div>
      <div className="rd-legend rd-legend-key" aria-label="12-month chart legend">
        <span><i className="rd-key-line" />Rolling balance</span>
        <span><i className="rd-key-dot rd-key-income" />Positive end</span>
        <span><i className="rd-key-dot rd-key-neg" />Negative end</span>
        <span><i className="rd-key-dot rd-key-muted" />Not recorded yet</span>
        <span><i className="rd-key-zero" />Zero line</span>
      </div>
    </>
  );
}

export function ExpectedVsActualChart({
  data,
  selectedMonth,
  onSelect,
}: {
  data: ExpectedVsActualSummary;
  selectedMonth: string | null;
  onSelect: (yearMonth: string) => void;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  const height = 310;
  const top = 28;
  const bottom = 252;
  const left = 68;
  const right = 880;
  const slot = (right - left) / Math.max(data.months.length, 1);

  const values = data.months.flatMap((m) => [m.actualNetOre, ...(m.expectedNetOre !== null ? [m.expectedNetOre] : [])]);
  const { lo, hi, step } = scale(Math.min(0, ...values), Math.max(0, ...values));
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const zeroY = y(0);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const barW = Math.min(24, Math.max(12, slot * 0.24));

  return (
    <>
      <div className="rd-chart">
        <svg viewBox={`0 0 900 ${height}`} aria-label="Expected versus actual monthly net results">
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={right}
                y1={y(v)}
                y2={y(v)}
                stroke={v === 0 ? "#b4bac6" : "#eef0f3"}
                strokeDasharray={v === 0 ? "3 5" : undefined}
              />
              <text x={left - 11} y={y(v) + 4} textAnchor="end">
                {whole(v).replace(" kr", "")}
              </text>
            </g>
          ))}
          {data.months.map((m, i) => {
            const cx = left + slot * (i + 0.5);
            const isSelected = selectedMonth === m.yearMonth;
            const label = monthLabel(m.yearMonth, "short") + " " + m.yearMonth.slice(0, 4);
            const expY = m.expectedNetOre !== null ? Math.min(zeroY, y(m.expectedNetOre)) : zeroY;
            const expH = m.expectedNetOre !== null ? Math.max(2, Math.abs(y(m.expectedNetOre) - zeroY)) : 0;
            const actY = Math.min(zeroY, y(m.actualNetOre));
            const actH = Math.max(2, Math.abs(y(m.actualNetOre) - zeroY));
            const actFill = !m.hasBaseline ? "#6b7280" : (m.netVarianceOre ?? 0) >= 0 ? "#0f8a5f" : "#d23f31";

            const tipPayload: Tip = m.hasBaseline
              ? {
                  x: cx,
                  y: Math.min(expY, actY),
                  label,
                  items: [
                    { name: "Expected net", amountOre: m.expectedNetOre ?? 0 },
                    { name: "Actual net", amountOre: m.actualNetOre },
                  ],
                  deltaOre: m.netVarianceOre ?? 0,
                }
              : {
                  x: cx,
                  y: actY,
                  label: label + " · No baseline locked",
                  deltaOre: m.actualNetOre,
                };

            return (
              <g
                key={m.yearMonth}
                className="rd-chart-point"
                role="button"
                tabIndex={0}
                aria-label={label + (m.hasBaseline ? " · Variance " + signed(m.netVarianceOre ?? 0) : " · No baseline locked")}
                onMouseEnter={() => setTip(tipPayload)}
                onMouseLeave={() => setTip(null)}
                onFocus={() => setTip(tipPayload)}
                onBlur={() => setTip(null)}
                onClick={() => onSelect(m.yearMonth)}
                onKeyDown={(e) => activate(e, () => onSelect(m.yearMonth))}
              >
                <rect x={cx - slot / 2} y={top} width={slot} height={bottom - top + 40} fill="transparent" />
                {isSelected && <rect x={cx - barW - 8} y={top - 4} width={barW * 2 + 16} height={bottom - top + 8} rx={8} fill="#f5f6f8" />}
                {m.hasBaseline ? (
                  <rect x={cx - barW - 2} y={expY} width={barW} height={expH} rx={3} fill="#c6cef0" opacity={isSelected ? 1 : 0.8} />
                ) : (
                  <rect x={cx - barW - 2} y={zeroY - 12} width={barW} height={12} rx={3} fill="none" stroke="#c9cdd6" strokeDasharray="3 2" />
                )}
                <rect x={cx + 2} y={actY} width={barW} height={actH} rx={3} fill={actFill} opacity={isSelected ? 1 : 0.85} />
                <text
                  x={cx}
                  y={Math.min(expY, actY) - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="600"
                  fill={m.hasBaseline ? actFill : "#8a90a0"}
                >
                  {m.hasBaseline ? ((m.netVarianceOre ?? 0) > 0 ? "+" : "") + whole(m.netVarianceOre ?? 0).replace(" kr", "") : "—"}
                </text>
                <text x={cx} y={bottom + 24} textAnchor="middle" fontWeight={isSelected ? "600" : undefined}>
                  {monthLabel(m.yearMonth, "short")}
                </text>
                {isSelected && <rect x={cx - 22} y={bottom + 32} width={44} height={3} rx={2} fill="#0f1115" />}
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} height={height} />
      </div>
      <div className="rd-legend rd-legend-key" aria-label="Expected versus actual legend">
        <span><i style={{ background: "#c6cef0", width: 10, height: 10, borderRadius: 2 }} />Expected net</span>
        <span><i style={{ background: "#0f8a5f", width: 10, height: 10, borderRadius: 2 }} />Actual (saved / on plan)</span>
        <span><i style={{ background: "#d23f31", width: 10, height: 10, borderRadius: 2 }} />Actual (shortfall)</span>
        <span><i style={{ background: "#6b7280", width: 10, height: 10, borderRadius: 2 }} />Actual (no baseline)</span>
      </div>
    </>
  );
}

export function SavingsTrajectoryChart({ points, targetOre }: { points: readonly SavingsTrajectoryPoint[]; targetOre: number }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (points.length < 2) return null;
  const W = 720, H = 200, L = 14, R = 14, T = 26, B = 28;
  const maxVal = Math.max(100000, targetOre, ...points.map((p) => p.cumulativeSavedOre)) * 1.12;
  const x = (i: number) => L + (i / (points.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - Math.max(0, v) / maxVal) * (H - T - B);
  const lineD = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.cumulativeSavedOre).toFixed(1)}`).join(" ");
  const areaD = `${lineD} L${x(points.length - 1).toFixed(1)},${(H - B).toFixed(1)} L${x(0).toFixed(1)},${(H - B).toFixed(1)} Z`;
  const active = hoverIdx !== null ? points[hoverIdx] : null;
  const activeX = hoverIdx !== null ? x(hoverIdx) : 0;
  const pctLeft = Math.max(12, Math.min(88, (activeX / W) * 100));
  const step = Math.max(1, Math.floor(points.length / 6));
  const mLbl = (ym: string) => monthLabel(ym, "short") + " " + ym.slice(2, 4);

  return <div className="rd-chart" onMouseLeave={() => setHoverIdx(null)}>
    <div className="rd-chart-stage">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Projected savings trajectory">
        <defs><linearGradient id="rd-sav-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0f8a5f" stopOpacity=".16" /><stop offset="100%" stopColor="#0f8a5f" stopOpacity="0" /></linearGradient></defs>
        {[0.25, 0.5, 0.75, 1].map((f) => {
          const gy = T + (1 - f) * (H - T - B);
          return <line key={f} x1={L} x2={W - R} y1={gy} y2={gy} stroke="#e7eaef" strokeDasharray="3 4" />;
        })}
        {targetOre > 0 && targetOre <= maxVal && <g>
          <line x1={L} x2={W - R} y1={y(targetOre)} y2={y(targetOre)} stroke="#1f2f8f" strokeWidth="1.2" strokeDasharray="5 4" opacity=".65" />
          <text x={W - R} y={y(targetOre) - 5} textAnchor="end" fontSize="10.5" fill="#1f2f8f" fontWeight="600">All active targets ({whole(targetOre)})</text>
        </g>}
        <path d={areaD} fill="url(#rd-sav-fill)" />
        <path d={lineD} fill="none" stroke="#0f8a5f" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        {points.map((p, i) => {
          const cx = x(i), cy = y(p.cumulativeSavedOre);
          const hasMilestone = p.milestones.length > 0;
          const isHover = hoverIdx === i;
          return <g key={p.yearMonth}>
            {hasMilestone && <>
              <line x1={cx} x2={cx} y1={T} y2={H - B} stroke="#1f2f8f" strokeWidth="1" strokeDasharray="2 3" opacity=".45" />
              <circle cx={cx} cy={cy} r={isHover ? 6.5 : 5} fill="#1f2f8f" stroke="#fff" strokeWidth="2" />
            </>}
            {!hasMilestone && isHover && <circle cx={cx} cy={cy} r="4.5" fill="#0f8a5f" stroke="#fff" strokeWidth="2" />}
            {(i === 0 || i === points.length - 1 || i % step === 0) && <text x={cx} y={H - 8} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="11" fill="#7c8594">{mLbl(p.yearMonth)}</text>}
            <rect x={Math.max(0, cx - (W - L - R) / (points.length * 2))} y={T} width={(W - L - R) / points.length} height={H - T - B} fill="transparent" onMouseEnter={() => setHoverIdx(i)} onFocus={() => setHoverIdx(i)} tabIndex={0} aria-label={`${mLbl(p.yearMonth)}: ${whole(p.cumulativeSavedOre)}`} />
          </g>;
        })}
      </svg>
      {active && <div className="rd-tooltip" style={{ left: `${pctLeft}%` }}>
        <strong>{mLbl(active.yearMonth)}</strong>
        <div className="rd-tt-bal">{whole(active.cumulativeSavedOre)} projected</div>
        {active.milestones.length > 0 && <div className="rd-tt-items">{active.milestones.map((m) => <span key={m.id}>★ Hits {m.name}</span>)}</div>}
      </div>}
    </div>
    <div className="rd-legend" aria-label="Chart reference">
      <span><i style={{ background: "#0f8a5f" }} />Cumulative savings</span>
      <span><i style={{ background: "#1f2f8f" }} />Goal milestone reached</span>
    </div>
  </div>;
}
