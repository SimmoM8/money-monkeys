import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareConsentSession, consentFailureMessage } from "./consent-session.ts";
import { ProviderError } from "../../../packages/core/src/bank-errors.ts";

const session = {
  session_id: "synthetic-session", aspsp: { name: "Klarna", country: "SE" },
  access: { valid_until: "2099-01-01T00:00:00Z" },
  accounts: [
    { identification_hash: "synthetic-no-uid", name: "Unavailable account" },
    { identification_hash: "synthetic-stable", identification_hashes: ["synthetic-alternate"], uid: "synthetic-uid", name: "Synthetic account", currency: "SEK", cash_account_type: "CACC" },
  ],
};
const prepare = (value = session, expected = "Klarna") => prepareConsentSession(value, expected, "synthetic-owner", async () => "synthetic-iban-hash");

test("Klarna mixed response retains the complete account and counts missing UIDs", async () => {
  const result = await prepare();
  assert.equal(result.skippedAccounts, 1);
  assert.deepEqual(result.accounts, [{ uid: "synthetic-uid", account_hash: "synthetic-stable", identity_hashes: ["synthetic-stable", "synthetic-alternate"], iban_hash: null, iban_masked: null, name: "Synthetic account", currency: "SEK", cash_account_type: "CACC", include_balance: false }]);
  assert.equal(result.sessionId, session.session_id);
  assert.equal(result.validUntil, session.access.valid_until);
});
test("no UID or empty account list gives an actionable failure", async () => {
  for (const accounts of [[session.accounts[0]], [], [{ identification_hash: "synthetic", uid: " " }]]) {
    await assert.rejects(prepare({ ...session, accounts }), /Klarna did not return any accounts that can be synced/);
  }
});
test("identification_hash is still mandatory, even for an account without UID", async () => {
  await assert.rejects(prepare({ ...session, accounts: [...session.accounts, { name: "Missing identity" }] }), /without a stable identification hash/);
});
test("ASPSP name/country, session ID, expiry and account list are validated", async () => {
  await assert.rejects(prepare(session, "Handelsbanken"), /does not match/);
  await assert.rejects(prepare({ ...session, aspsp: { name: "Klarna", country: "NO" } }), /does not match/);
  await assert.rejects(prepare({ ...session, session_id: "" }), /missing a valid session/);
  await assert.rejects(prepare({ ...session, access: { valid_until: "invalid" } }), /missing a valid session/);
  await assert.rejects(prepare({ ...session, accounts: null }), /account list/);
});
test("complete non-Klarna accounts retain normal available-cash selection", async () => {
  const result = await prepare({ ...session, aspsp: { name: "Handelsbanken", country: "SE" }, accounts: [session.accounts[1]] }, "Handelsbanken");
  assert.equal(result.skippedAccounts, 0);
  assert.equal(result.accounts[0].include_balance, true);
});
test("safe provider diagnostics retain HTTP status and message", () => {
  assert.equal(consentFailureMessage(new ProviderError(403, "Application is not active"), "exchange session", []), "Enable Banking request failed (403): Application is not active");
});
test("callback identifiers, URLs and arbitrary SDK error text never reach diagnostics", () => {
  for (const message of ["Echoed short-code", "Echoed short-state", "Echoed short-session", "https://example.invalid/callback", "Bearer synthetic-token", "Echoed encoded%20code"]) {
    assert.equal(consentFailureMessage(new ProviderError(403, message), "exchange session", ["short-code", "short-state", "short-session", "encoded code"]), "Enable Banking request failed (403).");
  }
  assert.equal(consentFailureMessage(new Error("Unexpected private details"), "save consent", []), "Could not save consent in the database.");
});
test("validation errors survive safe redaction", async () => {
  await assert.rejects(prepare({ ...session, accounts: [] }), error => {
    assert.equal(consentFailureMessage(error, "validate session", []), "Klarna did not return any accounts that can be synced.");
    return true;
  });
});
