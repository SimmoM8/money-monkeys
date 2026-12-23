import type { PlanningWarning } from "./planning";
import type { Bill, Debt, Subscription } from "./database";
import { workspaceJudgements, EMPTY_WORKSPACE_EXTRAS, type WorkspaceExtras } from "./redesign-model";

type OverlapInput = {
  bills?: readonly Bill[];
  debts?: readonly Debt[];
  subscriptions?: readonly Subscription[];
  planning?: { obligations: readonly { id: string; status: string }[] };
  workspacePlans?: readonly Record<string, unknown>[];
  debtItems?: readonly { bill_id: string | null; obligation_id: string | null }[];
};

const decided = (status: string | undefined) => status === "firm" || status === "family" || status === "disputed" || status === "duplicate";

/** Warn only when a recorded commitment still lacks an explicit accountant decision. */
export function overlapWarning(input: OverlapInput): PlanningWarning | null {
  const obligations = (input.planning?.obligations ?? []).filter(o => o.status === "open" || o.status === "partial");
  const debts = (input.debts ?? []).filter(d => d.remaining_balance_ore > 0 && d.status !== "settled");
  const bills = (input.bills ?? []).filter(b => b.status === "pending");
  if (!obligations.length || !(debts.length || bills.length || (input.subscriptions ?? []).some(s => s.status === "active"))) return null;
  const judgements = workspaceJudgements({ ...EMPTY_WORKSPACE_EXTRAS, plans: (input.workspacePlans ?? []) as WorkspaceExtras["plans"] });
  const linked = new Set((input.debtItems ?? []).flatMap(i => [...(i.bill_id ? ["bill:" + i.bill_id] : []), ...(i.obligation_id ? ["obligation:" + i.obligation_id] : [])]));
  const replaced = new Set((input.debts ?? []).flatMap(d => d.workspace_ref ? [d.workspace_ref, d.workspace_ref.startsWith("off:") ? d.workspace_ref : "off:" + d.workspace_ref] : []));
  const undecided: string[] = [];
  for (const debt of debts) {
    const id = "debt:" + debt.id;
    if (replaced.has(id) || linked.has(id)) continue;
    if (debt.status && debt.status !== "needs_review") continue;
    if (decided(judgements.commitments[id]?.status)) continue;
    undecided.push(id);
  }
  for (const bill of bills) {
    const id = "bill:" + bill.id;
    if (replaced.has(id) || linked.has(id)) continue;
    if (decided(judgements.commitments[id]?.status)) continue;
    undecided.push(id);
  }
  for (const obligation of obligations) {
    const id = "obligation:" + obligation.id;
    if (replaced.has(id) || linked.has(id)) continue;
    if (decided(judgements.commitments[id]?.status)) continue;
    undecided.push(id);
  }
  if (!undecided.length) return null;
  return { code: "possible_overlap", message: "Some recorded debts, bills and obligations still need an explicit decision before overlap can be ruled out." };
}
