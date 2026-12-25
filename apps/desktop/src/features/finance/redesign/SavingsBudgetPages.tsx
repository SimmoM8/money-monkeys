import { useMemo, useState } from "react";
import {
  buildMonthlyBudgetView,
  buildSavingsForecast,
  calculateMonthlySavingsRate,
  parseSek,
  selectBudgetForMonth,
  shiftMonth,
  workspaceJudgements,
  workspaceSpending,
  type FinanceRepository,
  type FinanceSnapshot,
  type SavingsGoal,
  type SavingsGoalKind,
  type WorkspaceExtras,
} from "@money-monkeys/core";
import { monthLabel, SavingsTrajectoryChart, whole } from "./charts";
import type { Page } from "./parts";
const kr = whole;
const monthName = (ym: string) => monthLabel(ym, "short") + " " + ym.slice(0, 4);

type SharedProps = {
  snapshot: FinanceSnapshot;
  repository: FinanceRepository;
  today: string;
  extras: WorkspaceExtras;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<boolean>;
  onNavigate: (page: Page) => void;
};

type GoalFormState = {
  id?: string;
  name: string;
  kind: SavingsGoalKind;
  targetSek: string;
  savedSek: string;
  targetDate: string;
  note: string;
};

const EMPTY_GOAL_FORM = (kind: SavingsGoalKind): GoalFormState => ({
  name: "",
  kind,
  targetSek: "",
  savedSek: "0",
  targetDate: "",
  note: "",
});

export function SavingsPage({ snapshot, repository, today, busy, run: rawRun, onNavigate }: SharedProps) {
  const run = (fn: () => Promise<unknown>) => rawRun(async () => { await fn(); });
  const currentMonth = today.slice(0, 7);
  const [tab, setTab] = useState<"active" | "wishlist">("active");
  const [form, setForm] = useState<GoalFormState | null>(null);
  const [formError, setFormError] = useState("");

  const budgets = snapshot.monthlyBudgets ?? [];
  const goals = snapshot.savingsGoals ?? [];
  const currentBudget = useMemo(() => selectBudgetForMonth(budgets, currentMonth), [budgets, currentMonth]);
  const rate = useMemo(() => calculateMonthlySavingsRate(currentBudget), [currentBudget]);
  const cashOre = snapshot.balance?.amount_ore ?? null;

  const forecast = useMemo(
    () =>
      buildSavingsForecast({
        goals,
        monthlyRateOre: rate.hasBaseline ? rate.effectiveRateOre : null,
        currentMonth,
        cashBalanceOre: cashOre,
        horizonMonths: 12,
      }),
    [goals, rate.hasBaseline, rate.effectiveRateOre, currentMonth, cashOre],
  );

  async function submitGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const name = form.name.trim();
    if (!name) { setFormError("Enter a name."); return; }
    let targetOre = 0, savedOre = 0;
    try {
      targetOre = parseSek(form.targetSek);
      savedOre = form.savedSek.trim() ? parseSek(form.savedSek) : 0;
    } catch {
      setFormError("Enter valid SEK amounts.");
      return;
    }
    if (targetOre <= 0) { setFormError("Target must be greater than 0 kr."); return; }
    if (savedOre < 0) { setFormError("Saved amount cannot be negative."); return; }
    setFormError("");
    const ok = await run(() =>
      repository.saveSavingsGoal({
        ...(form.id ? { id: form.id } : {}),
        name,
        kind: form.kind,
        status: "active",
        target_ore: targetOre,
        saved_ore: savedOre,
        priority: form.id ? (goals.find((g) => g.id === form.id)?.priority ?? goals.length) : goals.length,
        target_date: form.targetDate.trim() || null,
        note: form.note.trim() || null,
      }),
    );
    if (ok) setForm(null);
  }

  function startEdit(g: SavingsGoal) {
    setFormError("");
    setForm({
      id: g.id,
      name: g.name,
      kind: g.kind,
      targetSek: String(Math.round(g.target_ore / 100)),
      savedSek: String(Math.round(g.saved_ore / 100)),
      targetDate: g.target_date ?? "",
      note: g.note ?? "",
    });
  }

  async function promoteWishlist(g: SavingsGoal) {
    await run(() =>
      repository.saveSavingsGoal({
        id: g.id,
        name: g.name,
        kind: "goal",
        status: "active",
        target_ore: g.target_ore,
        saved_ore: g.saved_ore,
        priority: forecast.activeGoals.length,
        target_date: g.target_date,
        note: g.note,
      }),
    );
    setTab("active");
  }

  async function moveToWishlist(g: SavingsGoal) {
    await run(() =>
      repository.saveSavingsGoal({
        id: g.id,
        name: g.name,
        kind: "wishlist",
        status: "active",
        target_ore: g.target_ore,
        saved_ore: g.saved_ore,
        priority: g.priority,
        target_date: g.target_date,
        note: g.note,
      }),
    );
  }

  async function reorder(idx: number, dir: -1 | 1) {
    const ids = forecast.activeGoals.map((item) => item.goal.id);
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= ids.length) return;
    [ids[idx], ids[nextIdx]] = [ids[nextIdx]!, ids[idx]!];
    await run(() => repository.reorderSavingsGoals(ids));
  }

  return <div className="rd-view rd-main">
    <section className="rd-col">
      <div className="rd-sb-head">
        <div>
          <span className="rd-kicker">Savings &amp; Goals</span>
          <h1 className="rd-big">{kr(forecast.totalSavedOre)}</h1>
          <p className="rd-sub">
            {forecast.totalTargetOre > 0
              ? `${forecast.overallPct}% of ${kr(forecast.totalTargetOre)} across ${forecast.activeGoals.length} active ${forecast.activeGoals.length === 1 ? "goal" : "goals"}`
              : "Track savings goals, missions, and wishlist items with live hit-date forecasts."}
          </p>
        </div>
        <div className="rd-sb-actions">
          <div className="rd-seg" role="tablist" aria-label="Savings view">
            <button role="tab" aria-selected={tab === "active"} className={tab === "active" ? "is-on" : ""} onClick={() => setTab("active")}>Active Goals &amp; Missions ({forecast.activeGoals.length})</button>
            <button role="tab" aria-selected={tab === "wishlist"} className={tab === "wishlist" ? "is-on" : ""} onClick={() => setTab("wishlist")}>Wishlist ({forecast.wishlist.length})</button>
          </div>
          <button className="rd-primary-btn" disabled={busy} onClick={() => { setFormError(""); setForm(EMPTY_GOAL_FORM(tab === "wishlist" ? "wishlist" : "goal")); }}>
            + {tab === "wishlist" ? "Add wishlist item" : "Add goal"}
          </button>
        </div>
      </div>

      <div className="rd-strip">
        <div className="rd-stat">
          <span>Auto monthly rate</span>
          <strong className={rate.hasBaseline && rate.effectiveRateOre > 0 ? "is-pos" : ""}>
            {rate.hasBaseline ? `+${kr(rate.effectiveRateOre)}/mo` : "No baseline"}
          </strong>
          <small>{rate.hasBaseline ? `From ${monthName(rate.yearMonth!)} budget` : "Set in Budgeting"}</small>
        </div>
        <div className="rd-stat">
          <span>Remaining to target</span>
          <strong>{kr(forecast.totalRemainingOre)}</strong>
          <small>{forecast.activeGoals.length} active items</small>
        </div>
        <div className="rd-stat">
          <span>Bank balance</span>
          <strong>{cashOre !== null ? kr(cashOre) : "Unavailable"}</strong>
          <small>{forecast.unallocatedCashOre !== null ? `${kr(forecast.unallocatedCashOre)} unallocated` : "Sync bank to reconcile"}</small>
        </div>
        <div className="rd-stat">
          <span>Wishlist queue</span>
          <strong>{forecast.wishlist.length}</strong>
          <small>One-click promote anytime</small>
        </div>
      </div>

      {rate.hasBaseline ? (
        <div className="rd-formula-card">
          <span className="rd-label">Auto-calculated monthly savings rate ({monthName(rate.yearMonth!)})</span>
          <div className="rd-formula-row">
            <span>Income <b>{kr(rate.incomeOre)}</b></span>
            <span>− Fixed <b>{kr(rate.fixedBillsOre)}</b></span>
            <span>− Debt <b>{kr(rate.debtRepaymentsOre)}</b></span>
            <span>− Everyday <b>{kr(rate.everydayBudgetOre)}</b></span>
            <span className="rd-formula-eq">= <b className={rate.surplusOre >= 0 ? "is-pos" : "is-neg"}>{kr(rate.surplusOre)}/mo</b></span>
          </div>
        </div>
      ) : (
        <div className="rd-notice-card">
          <p><strong>No monthly budget baseline recorded yet.</strong> Savings hit-date forecasts stay blank until your Accountant (via <code>mm budget set</code>) or you record a monthly baseline in Budgeting.</p>
          <button className="rd-link-btn" onClick={() => onNavigate("budget")}>Open Budgeting →</button>
        </div>
      )}

      {form && (
        <form className="rd-inline-form" onSubmit={submitGoal}>
          <div className="rd-form-head">
            <strong>{form.id ? "Edit item" : form.kind === "wishlist" ? "New wishlist item" : "New savings goal"}</strong>
            <button type="button" className="rd-link-btn" onClick={() => setForm(null)}>Cancel</button>
          </div>
          {formError && <p className="rd-form-err" role="alert">{formError}</p>}
          <div className="rd-form-grid">
            <label><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Emergency buffer" required /></label>
            <label><span>Type</span>
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as SavingsGoalKind })}>
                <option value="goal">Goal</option>
                <option value="mission">Mission</option>
                <option value="wishlist">Wishlist</option>
              </select>
            </label>
            <label><span>Target (SEK)</span><input inputMode="numeric" value={form.targetSek} onChange={(e) => setForm({ ...form, targetSek: e.target.value })} placeholder="15000" required /></label>
            <label><span>Saved so far (SEK)</span><input inputMode="numeric" value={form.savedSek} onChange={(e) => setForm({ ...form, savedSek: e.target.value })} placeholder="0" /></label>
            <label><span>Target date (optional)</span><input type="date" value={form.targetDate} onChange={(e) => setForm({ ...form, targetDate: e.target.value })} /></label>
            <label><span>Note (optional)</span><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Context or milestone" /></label>
          </div>
          <div className="rd-form-foot">
            <button type="submit" className="rd-primary-btn" disabled={busy}>{form.id ? "Save changes" : "Add"}</button>
          </div>
        </form>
      )}

      {tab === "active" && <>
        <div className="rd-section-gap">
          <span className="rd-label">Projected savings trajectory (12 months)</span>
          <SavingsTrajectoryChart points={forecast.trajectory} targetOre={forecast.totalTargetOre} />
        </div>

        <div className="rd-section-gap">
          <span className="rd-label">Priority waterfall (funded top to bottom)</span>
          {forecast.activeGoals.length === 0 ? (
            <p className="rd-empty">No active goals or missions yet. Add one above or promote an item from your Wishlist.</p>
          ) : (
            <div className="rd-goal-list">
              {forecast.activeGoals.map((item, idx) => (
                <article key={item.goal.id} className="rd-goal-card">
                  <div className="rd-goal-top">
                    <div className="rd-goal-title">
                      <span className="rd-prio">#{idx + 1}</span>
                      <strong>{item.goal.name}</strong>
                      <span className="rd-pill-badge">{item.goal.kind === "mission" ? "Mission" : "Goal"}</span>
                      {item.goal.status !== "active" && <span className="rd-pill-badge is-muted">{item.goal.status}</span>}
                    </div>
                    <div className="rd-goal-hit">
                      {item.remainingOre === 0 ? (
                        <span className="rd-var-pill is-pos">Funded</span>
                      ) : item.forecastHitMonth ? (
                        <span className="rd-var-pill is-pos">Est. {monthName(item.forecastHitMonth)} · {item.monthsToHit} mo</span>
                      ) : (
                        <span className="rd-var-pill is-muted">Needs positive rate</span>
                      )}
                    </div>
                  </div>
                  <div className="rd-prog-track" aria-label={`${item.pct}% funded`}>
                    <div className="rd-prog-fill" style={{ width: `${item.pct}%` }} />
                  </div>
                  <div className="rd-goal-meta">
                    <span><b>{kr(item.goal.saved_ore)}</b> of {kr(item.goal.target_ore)} ({item.pct}%) · {kr(item.remainingOre)} left</span>
                    <div className="rd-goal-btns">
                      <button disabled={busy || idx === 0} onClick={() => void reorder(idx, -1)} aria-label={`Move ${item.goal.name} up`}>↑</button>
                      <button disabled={busy || idx === forecast.activeGoals.length - 1} onClick={() => void reorder(idx, 1)} aria-label={`Move ${item.goal.name} down`}>↓</button>
                      <button disabled={busy} onClick={() => startEdit(item.goal)}>Edit</button>
                      <button disabled={busy} onClick={() => void moveToWishlist(item.goal)}>To wishlist</button>
                      <button disabled={busy} className="is-danger" onClick={() => void run(() => repository.deleteSavingsGoal(item.goal.id))}>Delete</button>
                    </div>
                  </div>
                  {item.goal.note && <p className="rd-goal-note">{item.goal.note}</p>}
                </article>
              ))}
            </div>
          )}
        </div>
      </>}

      {tab === "wishlist" && (
        <div className="rd-section-gap">
          <span className="rd-label">Wishlist — promote any item to an active goal in one click</span>
          {forecast.wishlist.length === 0 ? (
            <p className="rd-empty">Your wishlist is empty. Park future purchases or ideas here without cluttering active goals.</p>
          ) : (
            <div className="rd-goal-list">
              {forecast.wishlist.map((item) => (
                <article key={item.id} className="rd-goal-card rd-wish-card">
                  <div className="rd-goal-top">
                    <div className="rd-goal-title">
                      <strong>{item.name}</strong>
                      <span className="rd-pill-badge is-muted">Wishlist</span>
                    </div>
                    <strong>{kr(item.target_ore)}</strong>
                  </div>
                  {item.note && <p className="rd-goal-note">{item.note}</p>}
                  <div className="rd-goal-meta">
                    <span>{item.saved_ore > 0 ? `${kr(item.saved_ore)} already set aside` : "Not started yet"}</span>
                    <div className="rd-goal-btns">
                      <button className="rd-promote-btn" disabled={busy} onClick={() => void promoteWishlist(item)}>↑ Promote to Goal</button>
                      <button disabled={busy} onClick={() => startEdit(item)}>Edit</button>
                      <button disabled={busy} className="is-danger" onClick={() => void run(() => repository.deleteSavingsGoal(item.id))}>Delete</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  </div>;
}

export function BudgetingPage({ snapshot, repository, today, extras, busy, run: rawRun, onNavigate }: SharedProps) {
  const run = (fn: () => Promise<unknown>) => rawRun(async () => { await fn(); });
  const [month, setMonth] = useState(today.slice(0, 7));
  const [extraSavingsOre, setExtraSavingsOre] = useState(0);
  const [extraDebtOre, setExtraDebtOre] = useState(0);
  const [editingBaseline, setEditingBaseline] = useState(false);
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [catInputSek, setCatInputSek] = useState("");
  const [expandedCat, setExpandedCat] = useState<string | null>(null);

  const judgements = useMemo(() => workspaceJudgements(extras), [extras]);
  const spending = useMemo(() => workspaceSpending(snapshot, month, judgements), [snapshot, month, judgements]);
  const view = useMemo(
    () =>
      buildMonthlyBudgetView({
        month,
        today,
        budgets: snapshot.monthlyBudgets ?? [],
        targets: snapshot.budgetCategoryTargets ?? [],
        spending,
        categories: snapshot.categories,
        extraSavingsOre,
        extraDebtOre,
      }),
    [month, today, snapshot.monthlyBudgets, snapshot.budgetCategoryTargets, spending, snapshot.categories, extraSavingsOre, extraDebtOre],
  );

  const [bForm, setBForm] = useState({ income: "", fixed: "", debt: "", savings: "", everyday: "", note: "" });
  const [bError, setBError] = useState("");

  function openBaselineEditor() {
    setBError("");
    setBForm({
      income: String(Math.round(view.incomeOre / 100)),
      fixed: String(Math.round(view.fixedBillsOre / 100)),
      debt: String(Math.round(view.debtRepaymentsOre / 100)),
      savings: String(Math.round(view.plannedSavingsOre / 100)),
      everyday: String(Math.round(view.everydayBudgetOre / 100)),
      note: view.note ?? "",
    });
    setEditingBaseline(true);
  }

  async function saveBaseline(e: React.FormEvent) {
    e.preventDefault();
    try {
      const ok = await run(() =>
        repository.saveMonthlyBudget({
          year_month: month,
          income_ore: parseSek(bForm.income || "0"),
          fixed_bills_ore: parseSek(bForm.fixed || "0"),
          debt_repayments_ore: parseSek(bForm.debt || "0"),
          planned_savings_ore: parseSek(bForm.savings || "0"),
          everyday_budget_ore: parseSek(bForm.everyday || "0"),
          note: bForm.note.trim() || null,
          rationale: "Updated monthly budget baseline in app",
        }),
      );
      if (ok) {
        setEditingBaseline(false);
        setExtraSavingsOre(0);
        setExtraDebtOre(0);
      }
    } catch {
      setBError("Enter valid SEK amounts.");
    }
  }

  async function commitTweaks() {
    if (!view.hasBaseline || (extraSavingsOre === 0 && extraDebtOre === 0)) return;
    const ok = await run(() =>
      repository.saveMonthlyBudget({
        year_month: month,
        income_ore: view.incomeOre,
        fixed_bills_ore: view.fixedBillsOre,
        debt_repayments_ore: view.debtRepaymentsOre,
        planned_savings_ore: view.plannedSavingsOre,
        everyday_budget_ore: view.everydayBudgetOre,
        note: view.note,
        rationale: `Adjusted budget in app (savings ${extraSavingsOre >= 0 ? "+" : ""}${Math.round(extraSavingsOre / 100)} kr, debt ${extraDebtOre >= 0 ? "+" : ""}${Math.round(extraDebtOre / 100)} kr)`,
      }),
    );
    if (ok) {
      setExtraSavingsOre(0);
      setExtraDebtOre(0);
    }
  }

  async function saveCategoryTarget(categoryKey: string) {
    try {
      const targetOre = parseSek(catInputSek);
      if (targetOre < 0) return;
      const ok = await run(() =>
        repository.saveBudgetCategoryTarget({
          year_month: month,
          category_key: categoryKey,
          target_ore: targetOre,
          rationale: "Updated everyday category target in app",
        }),
      );
      if (ok) setEditingCat(null);
    } catch {
      // ignore invalid input
    }
  }

  const hasTweaks = extraSavingsOre !== 0 || extraDebtOre !== 0;
  const elapsedPct = view.totalDays > 0 ? Math.min(100, Math.round((view.elapsedDays / view.totalDays) * 100)) : 0;
  const moneyMapRows = [
    { label: "Income", value: view.incomeOre, kind: "income" as const, note: view.isExactMonth ? monthName(month) : view.baselineMonth ? `Baseline from ${monthName(view.baselineMonth)}` : "" },
    { label: "→ Fixed bills & rent", value: -view.fixedBillsOre, kind: "out" as const, note: "Regular fixed commitments" },
    { label: "→ Debt repayments", value: -view.debtRepaymentsOre, kind: "out" as const, note: extraDebtOre !== 0 ? `Includes +${kr(extraDebtOre)} tweak` : "Scheduled debt payments" },
    { label: "→ Planned savings", value: -view.plannedSavingsOre, kind: "sav" as const, note: extraSavingsOre !== 0 ? `Includes +${kr(extraSavingsOre)} tweak` : "Feeds Savings & Goals" },
    { label: "→ Safe-to-spend everyday", value: view.everydayBudgetOre, kind: "everyday" as const, note: `${kr(view.spentEverydayOre)} spent · ${kr(view.remainingEverydayOre)} left` },
  ];

  return <div className="rd-view rd-main">
    <section className="rd-col">
      <div className="rd-sb-head">
        <div>
          <span className="rd-kicker">Budgeting · {monthName(month)}</span>
          <div className="rd-checkin-hero">
            <div>
              <span className="rd-label">Safe-to-spend this week</span>
              <h1 className={"rd-big " + (view.hasBaseline ? (view.safeThisWeekOre >= 0 ? "is-pos" : "is-neg") : "")}>
                {view.hasBaseline ? kr(view.safeThisWeekOre) : "—"}
              </h1>
            </div>
            <div className="rd-checkin-day">
              <span className="rd-label">Safe per day</span>
              <strong className={view.hasBaseline ? (view.safePerDayOre >= 0 ? "is-pos" : "is-neg") : ""}>
                {view.hasBaseline ? `${kr(view.safePerDayOre)}/day` : "—"}
              </strong>
              <small>Day {view.elapsedDays} of {view.totalDays} · {view.remainingDays} {view.remainingDays === 1 ? "day" : "days"} left</small>
            </div>
          </div>
          <div className="rd-prog-track rd-month-elapsed" aria-label={`${elapsedPct}% of month elapsed`}>
            <div className="rd-prog-fill is-subtle" style={{ width: `${elapsedPct}%` }} />
          </div>
        </div>
        <div className="rd-sb-actions">
          <div className="rd-month-nav">
            <button onClick={() => { setMonth(shiftMonth(month, -1)); setExtraSavingsOre(0); setExtraDebtOre(0); }} aria-label="Previous month">‹</button>
            <span>{monthName(month)}</span>
            <button onClick={() => { setMonth(shiftMonth(month, 1)); setExtraSavingsOre(0); setExtraDebtOre(0); }} aria-label="Next month">›</button>
          </div>
          <button className="rd-primary-btn" disabled={busy} onClick={openBaselineEditor}>
            {view.hasBaseline ? "Edit baseline" : "+ Set baseline"}
          </button>
        </div>
      </div>

      {!view.hasBaseline && !editingBaseline && (
        <div className="rd-notice-card">
          <p><strong>No monthly budget baseline recorded for {monthName(month)}.</strong> Ask your Accountant to record it via <code>mm budget set</code>, or click <strong>+ Set baseline</strong> above.</p>
        </div>
      )}

      {editingBaseline && (
        <form className="rd-inline-form" onSubmit={saveBaseline}>
          <div className="rd-form-head">
            <strong>Monthly budget baseline · {monthName(month)}</strong>
            <button type="button" className="rd-link-btn" onClick={() => setEditingBaseline(false)}>Cancel</button>
          </div>
          {bError && <p className="rd-form-err" role="alert">{bError}</p>}
          <div className="rd-form-grid">
            <label><span>Income (SEK)</span><input inputMode="numeric" value={bForm.income} onChange={(e) => setBForm({ ...bForm, income: e.target.value })} required /></label>
            <label><span>Fixed bills &amp; rent (SEK)</span><input inputMode="numeric" value={bForm.fixed} onChange={(e) => setBForm({ ...bForm, fixed: e.target.value })} required /></label>
            <label><span>Debt repayments (SEK)</span><input inputMode="numeric" value={bForm.debt} onChange={(e) => setBForm({ ...bForm, debt: e.target.value })} required /></label>
            <label><span>Planned savings (SEK)</span><input inputMode="numeric" value={bForm.savings} onChange={(e) => setBForm({ ...bForm, savings: e.target.value })} required /></label>
            <label><span>Everyday budget (SEK)</span><input inputMode="numeric" value={bForm.everyday} onChange={(e) => setBForm({ ...bForm, everyday: e.target.value })} required /></label>
            <label><span>Note (optional)</span><input value={bForm.note} onChange={(e) => setBForm({ ...bForm, note: e.target.value })} /></label>
          </div>
          <div className="rd-form-foot">
            <button type="submit" className="rd-primary-btn" disabled={busy}>Save baseline</button>
          </div>
        </form>
      )}

      {view.hasBaseline && <>
        <div className="rd-budget-grid">
          <div className="rd-map-card">
            <div className="rd-card-head">
              <span className="rd-label">Monthly money map</span>
              <button className="rd-link-btn" onClick={() => onNavigate("savings")}>View Savings &amp; Goals →</button>
            </div>
            <div className="rd-map-list">
              {moneyMapRows.map((row) => (
                <div key={row.label} className={"rd-map-row is-" + row.kind}>
                  <div>
                    <strong>{row.label}</strong>
                    <small>{row.note}</small>
                  </div>
                  <strong className={row.kind === "income" ? "is-pos" : row.kind === "everyday" ? (view.remainingEverydayOre >= 0 ? "is-pos" : "is-neg") : ""}>
                    {row.value < 0 ? `−${kr(-row.value)}` : kr(row.value)}
                  </strong>
                </div>
              ))}
              {view.unallocatedOre !== 0 && (
                <div className="rd-map-row is-muted">
                  <div><strong>Unallocated buffer</strong><small>Income minus all planned buckets</small></div>
                  <strong>{kr(view.unallocatedOre)}</strong>
                </div>
              )}
            </div>
          </div>

          <div className="rd-tweak-card">
            <span className="rd-label">What-if / Adjust this month</span>
            <p className="rd-sub-sm">Shift extra SEK from everyday spending toward savings or debt and watch your safe-to-spend update live.</p>
            <div className="rd-tweak-control">
              <div className="rd-tweak-label"><span>Shift to Savings</span><b>{extraSavingsOre >= 0 ? "+" : ""}{kr(extraSavingsOre)}</b></div>
              <div className="rd-tweak-btns">
                {[-50000, 0, 50000, 100000, 200000].map((val) => (
                  <button key={val} className={extraSavingsOre === val ? "is-on" : ""} onClick={() => setExtraSavingsOre(val)}>
                    {val === 0 ? "0" : `${val > 0 ? "+" : ""}${val / 100} kr`}
                  </button>
                ))}
              </div>
            </div>
            <div className="rd-tweak-control">
              <div className="rd-tweak-label"><span>Shift to Debt</span><b>{extraDebtOre >= 0 ? "+" : ""}{kr(extraDebtOre)}</b></div>
              <div className="rd-tweak-btns">
                {[-50000, 0, 50000, 100000, 200000].map((val) => (
                  <button key={val} className={extraDebtOre === val ? "is-on" : ""} onClick={() => setExtraDebtOre(val)}>
                    {val === 0 ? "0" : `${val > 0 ? "+" : ""}${val / 100} kr`}
                  </button>
                ))}
              </div>
            </div>
            {hasTweaks && (
              <div className="rd-tweak-foot">
                <button className="rd-link-btn" onClick={() => { setExtraSavingsOre(0); setExtraDebtOre(0); }}>Reset</button>
                <button className="rd-primary-btn" disabled={busy} onClick={() => void commitTweaks()}>Save to {monthName(month)} budget</button>
              </div>
            )}
          </div>
        </div>
      </>}

      <div className="rd-section-gap">
        <div className="rd-card-head">
          <span className="rd-label">Everyday category progress (live from Spending)</span>
          <small className="rd-muted-sm">{kr(view.spentEverydayOre)} spent of {kr(view.everydayBudgetOre)} everyday budget</small>
        </div>
        {view.categories.length === 0 ? (
          <p className="rd-empty">No everyday category targets or spending recorded for {monthName(month)} yet.</p>
        ) : (
          <div className="rd-cat-list">
            {view.categories.map((cat) => {
              const isExpanded = expandedCat === cat.categoryKey;
              const isEditing = editingCat === cat.categoryKey;
              const matchingTx = isExpanded
                ? spending.rows.filter((tx) => tx.category === cat.categoryKey)
                : [];
              return <article key={cat.categoryKey} className="rd-cat-card">
                <div className="rd-cat-top" onClick={() => setExpandedCat(isExpanded ? null : cat.categoryKey)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setExpandedCat(isExpanded ? null : cat.categoryKey); }}>
                  <div className="rd-goal-title">
                    <strong>{cat.label}</strong>
                    <span className={"rd-var-pill " + (cat.status === "ok" ? "is-pos" : cat.status === "over" ? "is-neg" : "is-muted")}>
                      {cat.status === "ok" ? "On track" : cat.status === "close" ? "Close" : cat.status === "over" ? "Over" : "Unbudgeted"}
                    </span>
                  </div>
                  <div className="rd-cat-nums">
                    <b>{kr(cat.spentOre)}</b>
                    <span> / {cat.budgetedOre > 0 ? kr(cat.budgetedOre) : "no target"}</span>
                  </div>
                </div>
                <div className="rd-prog-track">
                  <div className={"rd-prog-fill is-" + cat.status} style={{ width: `${Math.min(100, cat.pct)}%` }} />
                </div>
                <div className="rd-goal-meta">
                  <span>
                    {cat.status === "unbudgeted"
                      ? `Unbudgeted everyday spend (${kr(cat.spentOre)})`
                      : cat.remainingOre >= 0
                        ? `${kr(cat.remainingOre)} remaining`
                        : `Over by ${kr(-cat.remainingOre)}`}
                  </span>
                  <div className="rd-goal-btns">
                    {isEditing ? (
                      <span className="rd-inline-cat-edit">
                        <input inputMode="numeric" value={catInputSek} onChange={(e) => setCatInputSek(e.target.value)} placeholder="Target SEK" aria-label={`Target SEK for ${cat.label}`} />
                        <button className="rd-promote-btn" disabled={busy} onClick={() => void saveCategoryTarget(cat.categoryKey)}>Save</button>
                        <button onClick={() => setEditingCat(null)}>Cancel</button>
                      </span>
                    ) : (
                      <button disabled={busy} onClick={() => { setEditingCat(cat.categoryKey); setCatInputSek(String(Math.round(cat.budgetedOre / 100))); }}>
                        {cat.budgetedOre > 0 ? "Edit target" : "Set target"}
                      </button>
                    )}
                  </div>
                </div>
                {isExpanded && (
                  <div className="rd-cat-txs">
                    {matchingTx.length === 0 ? (
                      <small>No reviewed transactions in {cat.label} for {monthName(month)}.</small>
                    ) : (
                      matchingTx.map((tx) => (
                        <div key={tx.id} className="rd-cat-tx-row">
                          <span>{tx.date} · {tx.name}</span>
                          <b>{kr(tx.amountOre)}</b>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </article>;
            })}
          </div>
        )}
      </div>
    </section>
  </div>;
}
