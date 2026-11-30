import { admin, bank, check, hash } from "../_shared/enable-banking.ts";
import { prepareConsentSession, consentFailureMessage, type ConsentStage } from "../_shared/consent-session.ts";
import { syncOwner } from "../_shared/sync.ts";
const page=(message:string,status=200)=>new Response("Money Monkeys\n\n"+message,{status,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; frame-ancestors 'none'"}});
Deno.serve(async req=>{
 if(req.method!=="GET")return page("Method not allowed.",405);
 let stage:ConsentStage="read state";
 const sensitive:string[]=[];
 try{
   const params=new URL(req.url).searchParams,state=params.get("state"),code=params.get("code");
   if(state)sensitive.push(state);
   if(code)sensitive.push(code);
   if(!state||state.length>200)return page("Invalid or expired consent. Start again.",400);
   const db=admin();
   const pending=check(await db.from("bank_auth_states").delete().eq("state_hash",await hash(state)).gt("expires_at",new Date().toISOString()).select("user_id,aspsp_name,intent,connection_id,expected_revision").maybeSingle());
   if(!pending||!pending.intent||!code||params.has("error"))return page("Consent was not completed. Your saved connections were not changed. Return to Money Monkeys.",400);
   const userId=pending.user_id;
   stage="check target";
   // Check before exchanging the code; the database repeats this check atomically before committing.
   const old=check(await db.from("bank_connections").select("id,consent_revision").eq("user_id",userId).eq("provider","enable-banking").eq("aspsp_name",pending.aspsp_name).eq("aspsp_country","SE").maybeSingle());
   if(pending.intent==="add"?!!old:!old||old.id!==pending.connection_id||old.consent_revision!==pending.expected_revision)return page("This consent is no longer current. Return to Money Monkeys and start again.",409);
   stage="exchange session";
   const session=await bank<unknown>("/sessions",{code});
   if(session&&typeof session==="object"&&"session_id" in session&&typeof session.session_id==="string")sensitive.push(session.session_id);
   stage="validate session";
   const prepared=await prepareConsentSession(session,pending.aspsp_name,userId,hash);
   stage="save consent";
   const id=check(await db.rpc("bank_finish_consent",{p_user_id:userId,p_name:pending.aspsp_name,p_intent:pending.intent,p_connection_id:pending.connection_id,p_revision:pending.expected_revision,p_session:prepared.sessionId,p_valid_until:prepared.validUntil,p_accounts:prepared.accounts,p_skipped_accounts:prepared.skippedAccounts}));
   const warning=prepared.skippedAccounts?" "+prepared.skippedAccounts+" account(s) did not have a sync identifier and were not connected.":"";
   // Do not revoke the previous consent: a bank may share underlying consent across sessions.
   try{
     const result=await syncOwner(db,userId,id);
     return page((result.connections.some(c=>c.id===id&&c.status==="active")?"Bank connected and first sync completed. Return to Money Monkeys and refresh.":"Bank connected. First sync needs attention; return to Money Monkeys.")+warning);
   }catch{return page("Bank connected. First sync needs attention; return to Money Monkeys and retry."+warning,200);}
 }catch(error){
   const message=consentFailureMessage(error,stage,sensitive);
   console.error("Bank consent failed ("+stage+"): "+message);
   return page("Consent could not be completed. Saved connection records and transaction history were retained; check bank consent and retry. "+message,502);
 }
});
