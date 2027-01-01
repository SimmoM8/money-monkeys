import { useMemo, useState } from "react";
import {
  buildExpectedVsActual,
  buildMonthlyBudgetView,
  buildSavingsForecast,
  calculateMonthlySavingsRate,
  computeMonthlyRollover,
  parseNonNegativeSek,
  parseSek,
  selectBudgetForMonth,
  shiftMonth,
  workspaceJudgements,
  workspaceSpending,
  type FinanceRepository,
  type FinanceSnapshot,
  type SavingsGoal,
  type SavingsGoalKind,
  type WantedDatePrecision,
  type WorkspaceExtras,
} from "@money-monkeys/core";
import { monthLabel, SavingsTrajectoryChart, whole } from "./charts";
import type { Page } from "./parts";

const kr = whole;
const monthName = (ym: string) => monthLabel(ym, "short") + " " + ym.slice(0, 4);
const pctText = (pct: number | null) => (pct === null ? "—" : `${pct}% of income`);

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
  wantedDate: string;
  wantedPrecision: WantedDatePrecision;
  monthlyShareSek: string;
  note: string;
};

const EMPTY_GOAL_FORM = (kind: SavingsGoalKind): GoalFormState => ({
  name: "",
  kind,
  targetSek: "",
  savedSek: "0",
  wantedDate: "",
  wantedPrecision: "month",
  monthlyShareSek: "",
  note: "",
});

export function SavingsPage({ snapshot, repository, today, extras, busy, run: rawRun, onNavigate }: SharedProps) {
  const run = (fn: () => Promise<unknown>) => rawRun(async () => { await fn(); });
  const currentMonth = today.slice(0, 7);
  const [tab, setTab] = useState<"active" | "wishlist">("active");
  const [form, setForm] = useState<GoalFormState | null>(null);
  const [formError, setFormError] = useState("");

  const judgements = useMemo(() => workspaceJudgements(extras, currentMonth), [extras, currentMonth]);
  const budgets = snapshot.monthlyBudgets ?? [];
  const goals = snapshot.savingsGoals ?? [];
  const currentBudget = useMemo(() => selectBudgetForMonth(budgets, currentMonth), [budgets, currentMonth]);
  const rate = useMemo(() => calculateMonthlySavingsRate(currentBudget), [currentBudget]);
  const cashOre = snapshot.balance?.amount_ore ?? null;

  const expectedVsActual = useMemo(
    () =>
      buildExpectedVsActual({
        snapshot,
        judgements,
        currentMonth,
        snapshots: snapshot.forecastMonthlySnapshots ?? [],
        monthCount: 6,
      }),
    [snapshot, judgements, currentMonth],
  );

  const rollover = useMemo(
    () =>
      computeMonthlyRollover({
        expectedVsActual,
        currentMonth,
        activeGoals: goals,
        debts: snapshot.debts,
      }),
    [expectedVsActual, currentMonth, goals, snapshot.debts],
  );

  const forecast = useMemo(
    () =>
      buildSavingsForecast({
        goals,
        monthlyRateOre: rate.hasBudget ? rate.effectiveRateOre : null,
        incomeOre: rate.incomeOre,
        rolloverOre: rollover.rolloverOre,
        currentMonth,
        cashBalanceOre: cashOre,
        horizonMonths: 12,
      }),
    [goals, rate.hasBudget, rate.effectiveRateOre, rate.incomeOre, rollover.rolloverOre, currentMonth, cashOre],
  );

  async function submitGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const name = form.name.trim();
    if (!name) { setFormError("Enter a name."); return; }
    let targetOre = 0, savedOre = 0;
    let monthlyShareOre: number | null = null;
    try {
      targetOre = parseSek(form.targetSek);
      savedOre = form.savedSek.trim() ? parseNonNegativeSek(form.savedSek) : 0;
      if (form.monthlyShareSek.trim()) {
        monthlyShareOre = parseNonNegativeSek(form.monthlyShareSek);
      }
    } catch {
      setFormError("Enter valid SEK amounts (0 is allowed for saved and monthly share).");
      return;
    }
    const wantedDate = form.wantedDate.trim() || null;
    if (wantedDate && !/^(\d{4}-(0[1-9]|1[0-2])(-\d{2})?|\d{4}-W(0[1-9]|[1-4]\d|5[0-3]))$/.test(wantedDate)) {
      setFormError("Wanted date must be YYYY-MM (e.g. 2027-06), YYYY-Www (e.g. 2027-W24), or YYYY-MM-DD.");
      return;
    }
    const wantedPrecision: WantedDatePrecision = wantedDate
      ? (/^\d{4}-W/.test(wantedDate) ? "week" : /^\d{4}-\d{2}-\d{2}$/.test(wantedDate) ? "day" : "month")
      : form.wantedPrecision;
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
        wanted_date: wantedDate,
        wanted_precision: wantedPrecision,
        monthly_share_ore: monthlyShareOre,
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
      wantedDate: g.wanted_date ?? g.target_date ?? "",
      wantedPrecision: g.wanted_precision ?? "month",
      monthlyShareSek: g.monthly_share_ore !== undefined && g.monthly_share_ore !== null ? String(Math.round(g.monthly_share_ore / 100)) : "",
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
        wanted_date: g.wanted_date ?? g.target_date ?? null,
        wanted_precision: g.wanted_precision ?? "month",
        monthly_share_ore: g.monthly_share_ore ?? null,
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
        wanted_date: g.wanted_date ?? g.target_date ?? null,
        wanted_precision: g.wanted_precision ?? "month",
        monthly_share_ore: g.monthly_share_ore ?? null,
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
              ? `${forecast.overallPct}% of ${kr(forecast.totalTargetOre)} saved across ${forecast.activeGoals.length} active ${forecast.activeGoals.length === 1 ? "goal" : "goals"}`
              : "Track your savings goals and wishlist with predicted dates from your real budget."}
          </p>
        </div>
        <div className="rd-sb-actions">
          <div className="rd-seg" role="tablist" aria-label="Savings view">
            <button role="tab" aria-selected={tab === "active"} className={tab === "active" ? "is-on" : ""} onClick={() => setTab("active")}>Active Goals ({forecast.activeGoals.length})</button>
            <button role="tab" aria-selected={tab === "wishlist"} className={tab === "wishlist" ? "is-on" : ""} onClick={() => setTab("wishlist")}>Wishlist ({forecast.wishlist.length})</button>
          </div>
          <button className="rd-primary-btn" disabled={busy} onClick={() => { setFormError(""); setForm(EMPTY_GOAL_FORM(tab === "wishlist" ? "wishlist" : "goal")); }}>
            + {tab === "wishlist" ? "Add wishlist item" : "Add goal"}
          </button>
        </div>
      </div>

      <div className="rd-strip">
        <div className="rd-stat">
          <span>Monthly savings</span>
          <strong className={rate.hasBudget && rate.effectiveRateOre > 0 ? "is-pos" : ""}>
            {rate.hasBudget ? `${kr(rate.effectiveRateOre)}/mo` : "Not set"}
          </strong>
          <small>{rate.hasBudget ? `${pctText(rate.pctOfIncome)} · from ${monthName(rate.yearMonth!)} budget` : "Set your monthly budget"}</small>
        </div>
        <div className="rd-stat">
          <span>Last month rollover</span>
          <strong className={rollover.rolloverOre > 0 ? "is-pos" : rollover.rolloverOre < 0 ? "is-neg" : ""}>
            {rollover.hasSourceMonth ? `${rollover.rolloverOre > 0 ? "+" : ""}${kr(rollover.rolloverOre)}` : "None yet"}
          </strong>
          <small>{rollover.hasSourceMonth ? `From ${monthName(rollover.sourceMonth!)} vs forecast` : "Needs a closed month forecast"}</small>
        </div>
        <div className="rd-stat">
          <span>Left to reach targets</span>
          <strong>{kr(forecast.totalRemainingOre)}</strong>
          <small>{forecast.activeGoals.length} active · {forecast.wishlist.length} on wishlist</small>
        </div>
        <div className="rd-stat">
          <span>Bank balance</span>
          <strong>{cashOre !== null ? kr(cashOre) : "Unavailable"}</strong>
          <small>{forecast.unallocatedCashOre !== null ? `${kr(forecast.unallocatedCashOre)} outside goals` : "Sync bank to reconcile"}</small>
        </div>
      </div>

      {rate.hasBudget ? (
        <div className="rd-formula-card">
          <span className="rd-label">Where your monthly savings come from ({monthName(rate.yearMonth!)})</span>
          <div className="rd-formula-row">
            <span>Income <b>{kr(rate.incomeOre)}</b></span>
            {rate.rentOre > 0 && <span>− Rent <b>{kr(rate.rentOre)}</b></span>}
            <span>− Fixed bills <b>{kr(rate.fixedBillsOre)}</b></span>
            <span>− Debts <b>{kr(rate.debtRepaymentsOre)}</b></span>
            {rate.familyRepaymentsOre > 0 && <span>− Family <b>{kr(rate.familyRepaymentsOre)}</b></span>}
            <span>− Everyday <b>{kr(rate.everydayBudgetOre)}</b></span>
            <span className="rd-formula-eq">= <b className={rate.effectiveRateOre > 0 ? "is-pos" : ""}>{kr(rate.effectiveRateOre)}/mo</b> ({pctText(rate.pctOfIncome)})</span>
          </div>
        </div>
      ) : (
        <div className="rd-notice-card">
          <p><strong>No monthly budget saved yet.</strong> Goal predicted dates stay blank until your monthly budget is set in Budget or via <code>mm budget set</code>.</p>
          <button className="rd-link-btn" onClick={() => onNavigate("budget")}>Open Budget →</button>
        </div>
      )}

      {rollover.hasSourceMonth && rollover.rolloverOre !== 0 && (
        <div className={"rd-rollover-card " + (rollover.status === "surplus" ? "is-surplus" : "is-shortfall")}>
          <div className="rd-card-head">
            <strong>
              {rollover.status === "surplus"
                ? `+${kr(rollover.rolloverOre)} surplus carried over from ${monthName(rollover.sourceMonth!)}`
                : `${kr(rollover.rolloverOre)} shortfall from ${monthName(rollover.sourceMonth!)}`}
            </strong>
            <small>{rollover.sourceLine}</small>
          </div>
          {rollover.suggestions.length > 0 && (
            <div className="rd-rollover-sugs">
              <span className="rd-label">Suggested places for this surplus (you choose)</span>
              <div className="rd-sug-list">
                {rollover.suggestions.map((s) => (
                  <div key={s.id} className="rd-sug-chip">
                    <b>{s.label}</b>
                    <small>{s.reason} · {kr(s.remainingOre)} left</small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {form && (
        <form className="rd-inline-form" onSubmit={submitGoal}>
          <div className="rd-form-head">
            <strong>{form.id ? "Edit goal" : form.kind === "wishlist" ? "New wishlist item" : "New savings goal"}</strong>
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
            <label><span>Saved so far (SEK, 0 allowed)</span><input inputMode="numeric" value={form.savedSek} onChange={(e) => setForm({ ...form, savedSek: e.target.value })} placeholder="0" /></label>
            <label><span>Wanted by (YYYY-MM or YYYY-Www)</span><input value={form.wantedDate} onChange={(e) => setForm({ ...form, wantedDate: e.target.value })} placeholder="e.g. 2027-06 or 2027-W24" /></label>
            <label><span>Monthly share (SEK, optional)</span><input inputMode="numeric" value={form.monthlyShareSek} onChange={(e) => setForm({ ...form, monthlyShareSek: e.target.value })} placeholder="Auto by funding order" /></label>
            <label><span>Note (optional)</span><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Context or milestone" /></label>
          </div>
          <div className="rd-form-foot">
            <button type="submit" className="rd-primary-btn" disabled={busy}>{form.id ? "Save changes" : "Add"}</button>
          </div>
        </form>
      )}

      {tab === "active" && <>
        <div className="rd-section-gap">
          <span className="rd-label">Projected savings path (12 months · includes budget savings &amp; rollover)</span>
          <SavingsTrajectoryChart points={forecast.trajectory} targetOre={forecast.totalTargetOre} />
        </div>

        <div className="rd-section-gap">
          <div className="rd-order-banner">
            <span className="rd-label">Funding order</span>
            <p>{forecast.fundingOrderRule} Use ↑ / ↓ on any goal to change order.</p>
          </div>
          {forecast.activeGoals.length === 0 ? (
            <p className="rd-empty">No active goals yet. Add one above or promote an item from your Wishlist.</p>
          ) : (
            <div className="rd-goal-list">
              {forecast.activeGoals.map((item, idx) => (
                <article key={item.goal.id} className="rd-goal-card">
                  <div className="rd-goal-top">
                    <div className="rd-goal-title">
                      <span className="rd-prio">#{item.fundingOrderIndex}</span>
                      <strong>{item.goal.name}</strong>
                      <span className="rd-pill-badge">{item.goal.kind === "mission" ? "Mission" : "Goal"}</span>
                      <span className="rd-pill-badge is-muted">{item.goal.status}</span>
                    </div>
                    <div className="rd-goal-hit">
                      {item.scheduleStatus === "funded" ? (
                        <span className="rd-var-pill is-pos">Funded</span>
                      ) : item.scheduleStatus === "on_track" ? (
                        <span className="rd-var-pill is-pos">On track</span>
                      ) : item.scheduleStatus === "late" ? (
                        <span className="rd-var-pill is-neg">Late</span>
                      ) : item.scheduleStatus === "no_wanted_date" ? (
                        <span className="rd-var-pill is-pos">Est. {monthName(item.forecastHitMonth!)}</span>
                      ) : (
                        <span className="rd-var-pill is-muted">Needs monthly savings</span>
                      )}
                    </div>
                  </div>
                  <div className="rd-prog-track" aria-label={`${item.pct}% funded`}>
                    <div className="rd-prog-fill" style={{ width: `${item.pct}%` }} />
                  </div>
                  <div className="rd-goal-dates">
                    <span><b>Wanted by:</b> {item.wantedDateLabel ?? "Not set"}</span>
                    <span>
                      <b>Predicted:</b>{" "}
                      {item.remainingOre === 0
                        ? "Reached"
                        : item.forecastHitMonth
                          ? `${monthName(item.forecastHitMonth)} (${item.monthsToHit === 0 ? "this month" : `${item.monthsToHit} mo`})`
                          : "Not reachable at 0 kr/mo"}
                    </span>
                    <span>
                      <b>Monthly share:</b> {kr(item.monthlyShareOre)}/mo
                      {item.monthlySharePctOfIncome !== null ? ` (${item.monthlySharePctOfIncome}% of income)` : ""}
                    </span>
                  </div>
                  <div className="rd-goal-meta">
                    <span><b>{kr(item.goal.saved_ore)}</b> of {kr(item.goal.target_ore)} ({item.pct}% done) · {kr(item.remainingOre)} left</span>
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
            <p className="rd-empty">Your wishlist is empty. Park future ideas here without cluttering active goals.</p>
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
  const [editingBudget, setEditingBudget] = useState(false);
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [catInputSek, setCatInputSek] = useState("");
  const [expandedCat, setExpandedCat] = useState<string | null>(null);

  const judgements = useMemo(() => workspaceJudgements(extras, month), [extras, month]);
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

  const expectedVsActual = useMemo(
    () =>
      buildExpectedVsActual({
        snapshot,
        judgements,
        currentMonth: month,
        snapshots: snapshot.forecastMonthlySnapshots ?? [],
        monthCount: 6,
      }),
    [snapshot, judgements, month],
  );

  const rollover = useMemo(
    () =>
      computeMonthlyRollover({
        expectedVsActual,
        currentMonth: month,
        activeGoals: snapshot.savingsGoals ?? [],
        debts: snapshot.debts,
      }),
    [expectedVsActual, month, snapshot.savingsGoals, snapshot.debts],
  );

  const savingsForecast = useMemo(
    () =>
      buildSavingsForecast({
        goals: snapshot.savingsGoals ?? [],
        monthlyRateOre: view.hasBudget ? view.plannedSavingsOre : null,
        incomeOre: view.incomeOre,
        rolloverOre: rollover.rolloverOre,
        currentMonth: month,
        cashBalanceOre: snapshot.balance?.amount_ore ?? null,
        horizonMonths: 12,
      }),
    [snapshot.savingsGoals, view.hasBudget, view.plannedSavingsOre, view.incomeOre, rollover.rolloverOre, month, snapshot.balance?.amount_ore],
  );

  const [bForm, setBForm] = useState({ income: "0", rent: "0", fixed: "0", debt: "0", family: "0", savings: "0", everyday: "0", note: "" });
  const [bError, setBError] = useState("");

  function openBudgetEditor() {
    setBError("");
    setBForm({
      income: String(Math.round(view.incomeOre / 100)),
      rent: String(Math.round(view.rentOre / 100)),
      fixed: String(Math.round(view.fixedBillsOre / 100)),
      debt: String(Math.round(view.debtRepaymentsOre / 100)),
      family: String(Math.round(view.familyRepaymentsOre / 100)),
      savings: String(Math.round(view.plannedSavingsOre / 100)),
      everyday: String(Math.round(view.everydayBudgetOre / 100)),
      note: view.note ?? "",
    });
    setEditingBudget(true);
  }

  async function saveBudget(e: React.FormEvent) {
    e.preventDefault();
    try {
      const ok = await run(() =>
        repository.saveMonthlyBudget({
          year_month: month,
          income_ore: parseNonNegativeSek(bForm.income || "0"),
          rent_ore: parseNonNegativeSek(bForm.rent || "0"),
          fixed_bills_ore: parseNonNegativeSek(bForm.fixed || "0"),
          debt_repayments_ore: parseNonNegativeSek(bForm.debt || "0"),
          family_repayments_ore: parseNonNegativeSek(bForm.family || "0"),
          planned_savings_ore: parseNonNegativeSek(bForm.savings || "0"),
          everyday_budget_ore: parseNonNegativeSek(bForm.everyday || "0"),
          note: bForm.note.trim() || null,
          rationale: "Updated monthly budget in app",
        }),
      );
      if (ok) {
        setEditingBudget(false);
        setExtraSavingsOre(0);
        setExtraDebtOre(0);
      }
    } catch {
      setBError("Enter valid SEK amounts (0 is allowed).");
    }
  }

  async function commitTweaks() {
    if (!view.hasBudget || (extraSavingsOre === 0 && extraDebtOre === 0)) return;
    const ok = await run(() =>
      repository.saveMonthlyBudget({
        year_month: month,
        income_ore: view.incomeOre,
        rent_ore: view.rentOre,
        fixed_bills_ore: view.fixedBillsOre,
        debt_repayments_ore: view.debtRepaymentsOre,
        family_repayments_ore: view.familyRepaymentsOre,
        planned_savings_ore: view.plannedSavingsOre,
        everyday_budget_ore: view.everydayBudgetOre,
        note: view.note,
        rationale: `Adjusted monthly budget in app (savings ${extraSavingsOre >= 0 ? "+" : ""}${Math.round(extraSavingsOre / 100)} kr, debt ${extraDebtOre >= 0 ? "+" : ""}${Math.round(extraDebtOre / 100)} kr)`,
      }),
    );
    if (ok) {
      setExtraSavingsOre(0);
      setExtraDebtOre(0);
    }
  }

  async function saveCategoryTarget(categoryKey: string) {
    try {
      const targetOre = parseNonNegativeSek(catInputSek || "0");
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

  return <div className="rd-view rd-main">
    <section className="rd-col">
      <div className="rd-sb-head">
        <div>
          <span className="rd-kicker">Budget · {monthName(month)}</span>
          <div className="rd-checkin-hero">
            <div>
              <span className="rd-label">Safe to spend this week (everyday budget only, excludes savings)</span>
              <h1 className={"rd-big " + (view.hasBudget ? (view.safeThisWeekOre >= 0 ? "is-pos" : "is-neg") : "")}>
                {view.hasBudget ? kr(view.safeThisWeekOre) : "—"}
              </h1>
            </div>
            <div className="rd-checkin-day">
              <span className="rd-label">Safe per day</span>
              <strong className={view.hasBudget ? (view.safePerDayOre >= 0 ? "is-pos" : "is-neg") : ""}>
                {view.hasBudget ? `${kr(view.safePerDayOre)}/day` : "—"}
              </strong>
              <small>Day {view.elapsedDays} of {view.totalDays} · {view.remainingDays} {view.remainingDays === 1 ? "day" : "days"} left · Remaining everyday ÷ days left</small>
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
          <button className="rd-primary-btn" disabled={busy} onClick={openBudgetEditor}>
            {view.hasBudget ? "Edit monthly budget" : "+ Set monthly budget"}
          </button>
        </div>
      </div>

      {!view.hasBudget && !editingBudget && (
        <div className="rd-notice-card">
          <p><strong>No monthly budget saved for {monthName(month)} yet.</strong> Set your numbers here or ask your Accountant to run <code>mm budget set</code> (0 kr is allowed for any bucket).</p>
        </div>
      )}

      {rollover.hasSourceMonth && rollover.rolloverOre !== 0 && (
        <div className={"rd-rollover-card " + (rollover.status === "surplus" ? "is-surplus" : "is-shortfall")}>
          <div className="rd-card-head">
            <strong>
              {rollover.status === "surplus"
                ? `+${kr(rollover.rolloverOre)} carried over from ${monthName(rollover.sourceMonth!)}`
                : `${kr(rollover.rolloverOre)} shortfall from ${monthName(rollover.sourceMonth!)}`}
            </strong>
            <small>{rollover.sourceLine}</small>
          </div>
          {rollover.suggestions.length > 0 && (
            <div className="rd-rollover-sugs">
              <span className="rd-label">Suggested places for this surplus (you choose)</span>
              <div className="rd-sug-list">
                {rollover.suggestions.map((s) => (
                  <div key={s.id} className="rd-sug-chip">
                    <b>{s.label}</b>
                    <small>{s.reason} · {kr(s.remainingOre)} left</small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {editingBudget && (
        <form className="rd-inline-form" onSubmit={saveBudget}>
          <div className="rd-form-head">
            <strong>Monthly budget · {monthName(month)}</strong>
            <button type="button" className="rd-link-btn" onClick={() => setEditingBudget(false)}>Cancel</button>
          </div>
          {bError && <p className="rd-form-err" role="alert">{bError}</p>}
          <div className="rd-form-grid">
            <label><span>Income (SEK)</span><input inputMode="numeric" value={bForm.income} onChange={(e) => setBForm({ ...bForm, income: e.target.value })} required /></label>
            <label><span>Rent (SEK)</span><input inputMode="numeric" value={bForm.rent} onChange={(e) => setBForm({ ...bForm, rent: e.target.value })} required /></label>
            <label><span>Fixed bills (SEK)</span><input inputMode="numeric" value={bForm.fixed} onChange={(e) => setBForm({ ...bForm, fixed: e.target.value })} required /></label>
            <label><span>Scheduled debts (SEK)</span><input inputMode="numeric" value={bForm.debt} onChange={(e) => setBForm({ ...bForm, debt: e.target.value })} required /></label>
            <label><span>Family repayments (SEK)</span><input inputMode="numeric" value={bForm.family} onChange={(e) => setBForm({ ...bForm, family: e.target.value })} required /></label>
            <label><span>Savings (SEK, 0 allowed)</span><input inputMode="numeric" value={bForm.savings} onChange={(e) => setBForm({ ...bForm, savings: e.target.value })} required /></label>
            <label><span>Everyday spending (SEK)</span><input inputMode="numeric" value={bForm.everyday} onChange={(e) => setBForm({ ...bForm, everyday: e.target.value })} required /></label>
            <label><span>Note (optional)</span><input value={bForm.note} onChange={(e) => setBForm({ ...bForm, note: e.target.value })} /></label>
          </div>
          <div className="rd-form-foot">
            <button type="submit" className="rd-primary-btn" disabled={busy}>Save monthly budget</button>
          </div>
        </form>
      )}

      {view.hasBudget && (
        <div className="rd-budget-grid">
          <div className="rd-map-card">
            <div className="rd-card-head">
              <span className="rd-label">Monthly money map (same numbers used in Forecast &amp; Home)</span>
              <button className="rd-link-btn" onClick={() => onNavigate("savings")}>View Savings &amp; Goals →</button>
            </div>
            <div className="rd-map-list">
              {view.parts.map((part) => (
                <div key={part.key} className={"rd-map-row is-" + part.key}>
                  <div>
                    <strong>{part.key === "income" ? part.label : `→ ${part.label}`}</strong>
                    <small>{part.source}</small>
                    {part.key === "savings" && savingsForecast.activeGoals.length > 0 && (
                      <div className="rd-goal-share-chips">
                        {savingsForecast.activeGoals.map((g) => (
                          <span key={g.goal.id} className="rd-pill-badge">
                            #{g.fundingOrderIndex} {g.goal.name}: {kr(g.monthlyShareOre)} ({g.monthlySharePctOfIncome !== null ? `${g.monthlySharePctOfIncome}%` : "—"})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rd-map-right">
                    <strong className={part.key === "income" ? "is-pos" : part.key === "everyday" ? (view.remainingEverydayOre >= 0 ? "is-pos" : "is-neg") : ""}>
                      {part.key === "income" || part.key === "everyday" || part.key === "savings" ? kr(part.amountOre) : `−${kr(part.amountOre)}`}
                    </strong>
                    <small>{pctText(part.pctOfIncome)}</small>
                  </div>
                </div>
              ))}
              {view.unallocatedOre !== 0 && (
                <div className="rd-map-row is-muted">
                  <div><strong>Unallocated</strong><small>Income minus all planned parts above</small></div>
                  <div className="rd-map-right"><strong>{kr(view.unallocatedOre)}</strong></div>
                </div>
              )}
            </div>
          </div>

          <div className="rd-tweak-card">
            <span className="rd-label">What-if / Adjust this month</span>
            <p className="rd-sub-sm">Shift extra SEK from everyday spending toward savings or debt and watch your safe-to-spend and goal dates update live.</p>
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
      )}

      <div className="rd-section-gap">
        <div className="rd-card-head">
          <span className="rd-label">Everyday categories (live reviewed Spending vs budget)</span>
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
                    <span> / {cat.budgetedOre > 0 ? `${kr(cat.budgetedOre)}${cat.pctOfIncome !== null ? ` (${cat.pctOfIncome}%)` : ""}` : "no target"}</span>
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
