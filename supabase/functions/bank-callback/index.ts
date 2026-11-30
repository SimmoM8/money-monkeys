import { admin, bank, check, hash } from "../_shared/enable-banking.ts";
import { normalizeIban } from "../../../packages/core/src/bank-lifecycle.ts";
import { syncOwner } from "../_shared/sync.ts";
type Session={session_id:string;aspsp:{name:string;country:string};access:{valid_until:string};accounts:{
 uid:string;identification_hash:string;identification_hashes?:string[];name?:string;product?:string;account_id?:{iban?:string};currency?:string;cash_account_type?:string;credit_limit?:unknown;
}[]};
const page=(message:string,status=200)=>new Response("Money Monkeys\n\n"+message,{status,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; frame-ancestors 'none'"}});
Deno.serve(async req=>{
 if(req.method!=="GET")return page("Method not allowed.",405);
 try{
   const params=new URL(req.url).searchParams,state=params.get("state"),code=params.get("code");
   if(!state||state.length>200)return page("Invalid or expired consent. Start again.",400);
   const db=admin();
   const pending=check(await db.from("bank_auth_states").delete().eq("state_hash",await hash(state)).gt("expires_at",new Date().toISOString()).select("user_id,aspsp_name,intent,connection_id,expected_revision").maybeSingle());
   if(!pending||!pending.intent||!code||params.has("error"))return page("Consent was not completed. Your saved connections were not changed. Return to Money Monkeys.",400);
   const userId=pending.user_id;
   // Check before exchanging the code; the database repeats this check atomically before committing.
   const old=check(await db.from("bank_connections").select("id,consent_revision").eq("user_id",userId).eq("provider","enable-banking").eq("aspsp_name",pending.aspsp_name).eq("aspsp_country","SE").maybeSingle());
   if(pending.intent==="add"?!!old:!old||old.id!==pending.connection_id||old.consent_revision!==pending.expected_revision)return page("This consent is no longer current. Return to Money Monkeys and start again.",409);
   const session=await bank<Session>("/sessions",{code});
   if(session.aspsp.country!=="SE"||session.aspsp.name!==pending.aspsp_name||!session.session_id||!Number.isFinite(Date.parse(session.access.valid_until))||!session.accounts.length)throw new Error("Session mismatch.");
   if(session.accounts.some(a=>!a.identification_hash||!a.uid))throw new Error("Missing stable account identity.");
   const accounts=await Promise.all(session.accounts.map(async a=>{
     const iban=normalizeIban(a.account_id?.iban);
     return {uid:a.uid,account_hash:a.identification_hash,identity_hashes:[...new Set([a.identification_hash,...(a.identification_hashes??[])])],iban_hash:iban?await hash(userId+":"+iban):null,iban_masked:iban?"••••"+iban.slice(-4):null,name:(a.name||a.product||"Bank account").slice(0,500),currency:a.currency||"UNKNOWN",cash_account_type:a.cash_account_type??null,include_balance:a.currency==="SEK"&&a.cash_account_type==="CACC"&&!a.credit_limit&&!/klarna/i.test(session.aspsp.name)};
   }));
   const id=check(await db.rpc("bank_finish_consent",{p_user_id:userId,p_name:session.aspsp.name,p_intent:pending.intent,p_connection_id:pending.connection_id,p_revision:pending.expected_revision,p_session:session.session_id,p_valid_until:session.access.valid_until,p_accounts:accounts}));
   // Do not revoke the previous consent: a bank may share underlying consent across sessions.
   try{
     const result=await syncOwner(db,userId,id);
     return page(result.connections.some(c=>c.id===id&&c.status==="active")?"Bank connected and first sync completed. Return to Money Monkeys and refresh.":"Bank connected. First sync needs attention; return to Money Monkeys.");
   }catch{return page("Bank connected. First sync needs attention; return to Money Monkeys and retry.",200);}
 }catch{return page("Consent could not be completed. Saved connection records and transaction history were retained; check bank consent and retry.",502);}
});
