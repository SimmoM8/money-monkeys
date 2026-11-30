import { ProviderError, readProviderError } from "../../../packages/core/src/bank-errors.ts";
export { ProviderError };
import { importPKCS8, SignJWT } from "npm:jose@6.1.3";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

export function secret(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing server configuration.");
  return value;
}
export function admin() {
  return createClient(secret("SUPABASE_URL"), secret("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
}
export type Admin = ReturnType<typeof admin>;
export async function owner(req: Request, db: Admin): Promise<string> {
  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Authentication required.");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Authentication required.");
  return data.user.id;
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function bank<T>(path: string, body?: unknown, method: "GET"|"POST"|"DELETE" = body === undefined ? "GET" : "POST"): Promise<T> {
  const pem = secret("ENABLE_BANKING_PRIVATE_KEY").replace(/\\n/g,"\n");
  const key = await importPKCS8(pem, "RS256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", typ: "JWT", kid: secret("ENABLE_BANKING_APP_ID") })
    .setIssuer("enablebanking.com").setAudience("api.enablebanking.com").setIssuedAt().setExpirationTime("5m").sign(key);
  const response = await fetch("https://api.enablebanking.com" + path, {
    method,
    headers: { authorization: "Bearer " + token, accept: "application/json", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "error", signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    // Suppress echoed credentials and consent/session identifiers before reporting any message.
    const request = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const sensitive = [token, ...pem.split(/\r?\n/), ...path.split(/[/?&=]/u).filter(part => part.length >= 16),
      ...["ENABLE_BANKING_APP_ID","SUPABASE_SERVICE_ROLE_KEY","BANK_SYNC_CRON_SECRET"].map(name => Deno.env.get(name) ?? ""),
      ...["state","code","session_id"].map(name => typeof request[name] === "string" ? request[name] as string : "")];
    throw await readProviderError(response, sensitive);
  }
  if (method === "DELETE") return undefined as T;
  return await response.json() as T;
}
export async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,"0")).join("");
}
export async function cronAuthorized(req: Request) {
  const expected = Deno.env.get("BANK_SYNC_CRON_SECRET");
  const actual = req.headers.get("x-bank-sync-secret");
  if (!expected || expected.length < 32 || !actual) return false;
  const a = await hash(actual), b = await hash(expected);
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff === 0;
}
const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS", "cache-control": "no-store" };
export function json(data: unknown, status=200) { return Response.json(data,{status,headers}); }
export function endpoint(handler: (req:Request,db:Admin)=>Promise<unknown>) {
  Deno.serve(async req => {
    if(req.method==="OPTIONS") return new Response(null,{headers});
    if(req.method!=="POST") return json({error:"Method not allowed."},405);
    try { return json(await handler(req,admin())); }
    catch(e) { return json({error:e instanceof HttpError ? e.message : e instanceof ProviderError ? e.message : "Bank operation failed. Check configuration and retry."},e instanceof HttpError?e.status:502); }
  });
}
export function check<T>(result: {data:T;error:unknown}): T {
  if(result.error) throw new Error("Database operation failed.");
  return result.data;
}
import type { AuthMethod } from "../../../packages/core/src/bank-lifecycle.ts";
export type Aspsp = { auth_methods?:AuthMethod[]; logo?:string; name:string; country:string; psu_types?:string[]; maximum_consent_validity:number };
export async function banks() {
  const data = await bank<{aspsps:Aspsp[]}>("/aspsps?country=SE");
  return data.aspsps.filter(a=>a.country==="SE" && (!a.psu_types || a.psu_types.includes("personal")));
}
