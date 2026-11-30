import { requireBankConsentUrl } from "../../../packages/core/src/bank-consent.ts";
import { endpoint, owner, banks, bank, secret, hash, check, HttpError } from "../_shared/enable-banking.ts";
endpoint(async(req,db)=>{
  const userId=await owner(req,db);
  const {name}=await req.json();
  if(typeof name!=="string")throw new HttpError(400,"Select a bank.");
  const aspsp=(await banks()).find(a=>a.name===name);
  if(!aspsp)throw new HttpError(400,"Bank not available.");
  const state=crypto.randomUUID()+crypto.randomUUID();
  const redirect=secret("BANK_REDIRECT_URL");
  if(new URL(redirect).protocol!=="https:")throw new Error("Invalid redirect.");
  const seconds=Math.min(90*86400,aspsp.maximum_consent_validity||90*86400);
  const valid_until=new Date(Date.now()+seconds*1000).toISOString();
  check(await db.from("bank_auth_states").delete().eq("user_id",userId).lt("expires_at",new Date().toISOString()));
  check(await db.from("bank_auth_states").insert({state_hash:await hash(state),user_id:userId,aspsp_name:name,expires_at:new Date(Date.now()+20*60000).toISOString()}));
  const data=await bank<{url:string}>("/auth",{access:{valid_until},aspsp:{name,country:"SE"},state,redirect_url:redirect,psu_type:"personal"});
  let url: string;
  try { url = requireBankConsentUrl(data.url); }
  catch { throw new HttpError(502, "Invalid bank authorization URL."); }
  return {url,validUntil:valid_until};
});
