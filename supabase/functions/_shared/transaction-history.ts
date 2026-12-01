/** Use UTC calendar dates, as specified by Enable Banking. */
export type ConnectionMetadata = Record<string, unknown>;
export function transactionHistoryRequest(now: Date, metadata: ConnectionMetadata, checkpoint: string | null) {
  const marker = metadata.full_history_fetched_at;
  const fullHistory = typeof marker !== "string" || !Number.isFinite(Date.parse(marker)) || !checkpoint;
  let from: Date;
  if (fullHistory) {
    // Subtract 24 calendar months, clamping leap day to the last valid day.
    const year = now.getUTCFullYear() - 2;
    const month = now.getUTCMonth();
    const day = Math.min(now.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
    from = new Date(Date.UTC(year, month, day));
  } else {
    from = new Date(Date.parse(checkpoint) - 7 * 86400000);
  }
  const params = new URLSearchParams({
    date_from: from.toISOString().slice(0, 10),
    date_to: now.toISOString().slice(0, 10),
    transaction_status: "BOOK",
  });
  if (fullHistory) params.set("strategy", "longest");
  return { fullHistory, params };
}

export type TransactionPage<T> = { transactions: T[]; continuation_key?: string | null };

/** A page can be empty but still have a continuation key. Keep all other parameters fixed. */
export async function* transactionPages<T>(
  params: URLSearchParams,
  fetchPage: (params: URLSearchParams) => Promise<TransactionPage<T>>,
): AsyncGenerator<TransactionPage<T>> {
  let continuation: string | null = null;
  const seen = new Set<string>();
  for (;;) {
    const query = new URLSearchParams(params);
    if (continuation) query.set("continuation_key", continuation);
    const page = await fetchPage(query);
    if (!Array.isArray(page.transactions)) throw new Error("Invalid bank transaction page.");
    yield page;
    continuation = page.continuation_key ?? null;
    if (!continuation) return;
    if (seen.has(continuation)) throw new Error("Repeated bank continuation key.");
    seen.add(continuation);
  }
}

/** Only publish the connection-wide marker once every active account has completed.
 * Missing account checkpoints independently trigger full fetches, even after this marker exists.
 */
export function completedHistoryMetadata(
  metadata: ConnectionMetadata,
  now: Date,
  accountCount: number,
  completedAccounts: number,
  fetchedFullHistory: boolean,
): ConnectionMetadata | undefined {
  if (!fetchedFullHistory || accountCount === 0 || completedAccounts !== accountCount) return undefined;
  return { ...metadata, full_history_fetched_at: now.toISOString() };
}
