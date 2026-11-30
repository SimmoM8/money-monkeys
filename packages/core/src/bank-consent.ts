/** Shared by the Edge Function and both clients. Native Tauri validation mirrors this list. */
const BANK_CONSENT_ORIGINS = new Set([
  "https://auth.enablebanking.com",
  "https://tilisy.enablebanking.com",
]);

export function requireBankConsentUrl(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid bank authorization URL.");
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error("Invalid bank authorization URL."); }
  if (url.protocol !== "https:" || !BANK_CONSENT_ORIGINS.has(url.origin) || url.username || url.password) {
    throw new Error("Invalid bank authorization URL.");
  }
  return url.href;
}

type BankName = { name: string; country: string };
type ConnectedBank = { aspsp_name: string; aspsp_country: string };
const normalizedName = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");

/** Filter all rows, including pinned banks; keep the provider's original name for consent. */
export function filterSwedishBanks<T extends BankName>(
  banks: readonly T[], connections: readonly ConnectedBank[], search: string,
): T[] {
  const connected = new Set(connections.filter(c => c.aspsp_country === "SE").map(c => normalizedName(c.aspsp_name)));
  const query = normalizedName(search);
  const seen = new Set<string>();
  const rank = (name: string) => /\bhandelsbanken\b/u.test(name) ? 0
    : /\bklarna\b/u.test(name) ? 1 : connected.has(name) ? 2 : 3;
  return banks.filter(bank => {
    const name = normalizedName(bank.name);
    if (bank.country !== "SE" || !name || !name.includes(query) || seen.has(name)) return false;
    seen.add(name);
    return true;
  }).sort((a, b) => rank(normalizedName(a.name)) - rank(normalizedName(b.name)));
}
