import { normalizeIban } from "../../../packages/core/src/bank-lifecycle.ts";
import { ProviderError, safeBankMessage } from "../../../packages/core/src/bank-errors.ts";

class ConsentValidationError extends Error {}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const nonblank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Validate provider identity and keep only accounts with an endpoint UID. Never invent one. */
export async function prepareConsentSession(value: unknown, expectedBank: string, userId: string, hash: (value: string) => Promise<string>) {
  if (!record(value) || !record(value.aspsp) || value.aspsp.country !== "SE" || value.aspsp.name !== expectedBank) {
    throw new ConsentValidationError("Bank session does not match the requested Swedish bank.");
  }
  if (!nonblank(value.session_id) || !record(value.access) || !nonblank(value.access.valid_until) || !Number.isFinite(Date.parse(value.access.valid_until))) {
    throw new ConsentValidationError("Bank session is missing a valid session identifier or consent expiry.");
  }
  if (!Array.isArray(value.accounts)) throw new ConsentValidationError("Bank session did not contain an account list.");
  const accounts = [];
  let skippedAccounts = 0;
  for (const account of value.accounts as unknown[]) {
    if (!record(account) || !nonblank(account.identification_hash)) {
      throw new ConsentValidationError("Bank returned an account without a stable identification hash.");
    }
    if (!nonblank(account.uid)) { skippedAccounts++; continue; }
    const iban = normalizeIban(record(account.account_id) ? account.account_id.iban : undefined);
    const alternatives = Array.isArray(account.identification_hashes) ? account.identification_hashes.filter(nonblank) : [];
    accounts.push({
      uid: account.uid, account_hash: account.identification_hash,
      identity_hashes: [...new Set([account.identification_hash, ...alternatives])],
      iban_hash: iban ? await hash(userId + ":" + iban) : null,
      iban_masked: iban ? "••••" + iban.slice(-4) : null,
      name: (nonblank(account.name) ? account.name : nonblank(account.product) ? account.product : "Bank account").slice(0, 500),
      currency: nonblank(account.currency) ? account.currency : "UNKNOWN",
      cash_account_type: nonblank(account.cash_account_type) ? account.cash_account_type : null,
      include_balance: account.currency === "SEK" && account.cash_account_type === "CACC" && !account.credit_limit && !/klarna/i.test(expectedBank),
    });
  }
  if (!accounts.length) throw new ConsentValidationError((/klarna/i.test(expectedBank) ? "Klarna" : "The bank") + " did not return any accounts that can be synced.");
  return { sessionId: value.session_id, validUntil: value.access.valid_until, accounts, skippedAccounts };
}

export type ConsentStage = "read state" | "check target" | "exchange session" | "validate session" | "save consent";
const STAGE_MESSAGES: Record<ConsentStage, string> = {
  "read state": "Could not read the pending consent.",
  "check target": "Could not verify the saved connection.",
  "exchange session": "Could not exchange the consent code for a bank session.",
  "validate session": "Could not validate the returned bank session.",
  "save consent": "Could not save consent in the database.",
};

/** Provider messages have already been redacted by bank(); recheck against callback identifiers.
 * Unknown exceptions may contain arbitrary SDK data, so never expose their text or stack.
 */
export function consentFailureMessage(error: unknown, stage: ConsentStage, sensitive: readonly string[]): string {
  const secrets = sensitive.flatMap(value => [value, encodeURIComponent(value)]);
  if (error instanceof ProviderError) {
    return safeBankMessage(error.message, secrets) ?? new ProviderError(Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : 502).message;
  }
  if (error instanceof ConsentValidationError) return safeBankMessage(error.message, secrets) ?? STAGE_MESSAGES[stage];
  return STAGE_MESSAGES[stage];
}
