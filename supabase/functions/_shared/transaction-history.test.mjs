import assert from "node:assert/strict";
import { test } from "node:test";
import { transactionHistoryRequest, transactionPages, completedHistoryMetadata } from "./transaction-history.ts";

const now = new Date("2026-03-15T12:34:56Z");
const checkpoint = "2026-03-14T20:00:00Z";
const marker = { full_history_fetched_at: "2026-03-10T12:00:00Z", skipped_accounts_without_uid: 2, other: { keep: true } };
const fullParams = { date_from: "2024-03-15", date_to: "2026-03-15", transaction_status: "BOOK", strategy: "longest" };

test("first sync and existing connections without a marker request 24 months with longest", () => {
  for (const previous of [null, checkpoint]) {
    const request = transactionHistoryRequest(now, { skipped_accounts_without_uid: 2 }, previous);
    assert.equal(request.fullHistory, true);
    assert.deepEqual(Object.fromEntries(request.params), fullParams);
  }
});
test("a new account still gets full history after a connection was backfilled", () => {
  const request = transactionHistoryRequest(now, marker, null);
  assert.equal(request.fullHistory, true);
  assert.deepEqual(Object.fromEntries(request.params), fullParams);
});
test("incremental requests retain seven-day overlap and omit strategy", () => {
  const request = transactionHistoryRequest(now, marker, checkpoint);
  assert.equal(request.fullHistory, false);
  assert.deepEqual(Object.fromEntries(request.params), {
    date_from: "2026-03-07", date_to: "2026-03-15", transaction_status: "BOOK",
  });
});
test("24 calendar months clamp leap day rather than rolling into March", () => {
  const request = transactionHistoryRequest(new Date("2028-02-29T23:59:59Z"), {}, null);
  assert.equal(request.params.get("date_from"), "2026-02-28");
  assert.equal(request.params.get("date_to"), "2028-02-29");
});
test("invalid or null marker requires backfill", () => {
  for (const value of [null, "", "invalid", 123]) {
    assert.equal(transactionHistoryRequest(now, { full_history_fetched_at: value }, checkpoint).fullHistory, true);
  }
});
test("empty pages do not stop pagination, and request parameters stay fixed", async () => {
  const pages = [
    { transactions: [], continuation_key: "first" },
    { transactions: ["synthetic-a"], continuation_key: "second" },
    { transactions: [], continuation_key: "third" },
    { transactions: ["synthetic-b"], continuation_key: null },
  ];
  const requests = [];
  const received = [];
  const { params } = transactionHistoryRequest(now, {}, null);
  for await (const page of transactionPages(params, async query => {
    requests.push(Object.fromEntries(query));
    return pages[requests.length - 1];
  })) received.push(...page.transactions);
  assert.deepEqual(received, ["synthetic-a", "synthetic-b"]);
  assert.deepEqual(requests, [fullParams, { ...fullParams, continuation_key: "first" }, { ...fullParams, continuation_key: "second" }, { ...fullParams, continuation_key: "third" }]);
  assert.deepEqual(Object.fromEntries(params), fullParams);
});
test("pagination continues beyond 100 pages and stops on absent key", async () => {
  let calls = 0;
  let received = 0;
  for await (const page of transactionPages(new URLSearchParams(fullParams), async () => {
    calls++;
    return calls === 105 ? { transactions: ["synthetic-last"] } : { transactions: [], continuation_key: String(calls) };
  })) received += page.transactions.length;
  assert.equal(calls, 105);
  assert.equal(received, 1);
});
test("repeated continuation keys and failed requests reject", async () => {
  const consume = async fetch => {
    for await (const _ of transactionPages(new URLSearchParams(fullParams), fetch)) { /* consume */ }
  };
  await assert.rejects(consume(async () => ({ transactions: [], continuation_key: "repeat" })), /Repeated bank continuation key/);
  let calls = 0;
  await assert.rejects(consume(async () => {
    if (++calls === 1) return { transactions: [], continuation_key: "next" };
    throw new Error("Synthetic provider failure");
  }), /Synthetic provider failure/);
  assert.equal(calls, 2);
});
test("marker is merged only when every account completed a run that included a full fetch", () => {
  const original = { skipped_accounts_without_uid: 2, other: { keep: true } };
  assert.equal(completedHistoryMetadata(original, now, 2, 1, true), undefined);
  assert.equal(completedHistoryMetadata(original, now, 0, 0, true), undefined);
  assert.equal(completedHistoryMetadata(marker, now, 2, 2, false), undefined);
  assert.deepEqual(completedHistoryMetadata(original, now, 2, 2, true), {
    ...original, full_history_fetched_at: now.toISOString(),
  });
  assert.equal(original.full_history_fetched_at, undefined);
  assert.deepEqual(completedHistoryMetadata(marker, now, 2, 2, true), {
    ...marker, full_history_fetched_at: now.toISOString(),
  });
});
