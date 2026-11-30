/** Only expose short diagnostic text, never raw provider bodies or SDK errors. */
export function safeBankMessage(value: unknown, sensitive: readonly string[] = []): string | undefined {
  if (typeof value !== "string") return undefined;
  const message = value.trim();
  if (!message || message.length > 500 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(message)) return undefined;
  // Reject echoed URLs, bearer tokens, PEM material, JWTs, opaque keys and credential assignments.
  if (/https?:\/\/|-----BEGIN|-----END|\bBearer\s+\S+|\b(?:jwt|token|secret|password|api[_ -]?key|private[_ -]?key|authorization|apikey|session[_ -]?id|state|code)\s*[:=]\s*\S+|\b[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|[A-Za-z0-9_+/=-]{32,}/iu.test(message)) return undefined;
  if (sensitive.some(secret => secret.length > 0 && message.includes(secret))) return undefined;
  return message;
}

export class ProviderError extends Error {
  constructor(public status: number, diagnostic?: string) {
    super("Enable Banking request failed (" + status + ")" + (diagnostic ? ": " + diagnostic : "."));
    this.name = "ProviderError";
  }
}

/** Enable Banking ErrorResponse has message, numeric code and optional symbolic error.
 * Never expose detail, headers, raw response text or arbitrary fields.
 */
export async function readProviderError(response: Pick<Response, "status" | "json">, sensitive: readonly string[] = []): Promise<ProviderError> {
  let payload: unknown;
  try { payload = await response.json(); }
  catch { return new ProviderError(response.status); }
  if (!payload || typeof payload !== "object") return new ProviderError(response.status);
  const body = payload as Record<string, unknown>;
  const message = safeBankMessage(body.message, sensitive);
  const safeCode = (value: unknown) => {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 999999) {
      return value === response.status ? undefined : safeBankMessage(String(value), sensitive);
    }
    if (typeof value === "string" && /^[A-Z0-9][A-Z0-9_-]{0,30}$/u.test(value) && value !== String(response.status)) return safeBankMessage(value, sensitive);
    return undefined;
  };
  const codes = [...new Set([safeCode(body.code), safeCode(body.error)].filter((value): value is string => value !== undefined))];
  const diagnostic = [message, ...codes.map(code => "[" + code + "]")].filter(Boolean).join(" ");
  return new ProviderError(response.status, diagnostic || undefined);
}

/** Supabase FunctionsHttpError.context is the HTTP Response, including on React Native. */
export async function bankFunctionErrorMessage(error: unknown): Promise<string | undefined> {
  if (!error || typeof error !== "object" || !("context" in error)) return undefined;
  const context = error.context;
  if (!context || typeof context !== "object" || !("json" in context) || typeof context.json !== "function") return undefined;
  try {
    const body: unknown = await context.json();
    if (body && typeof body === "object" && "error" in body) return safeBankMessage(body.error);
  } catch { /* Missing, non-JSON or already consumed response. */ }
  return undefined;
}

export function bankConsentErrorMessage(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : reason;
  return safeBankMessage(message) ?? "Could not start consent.";
}
