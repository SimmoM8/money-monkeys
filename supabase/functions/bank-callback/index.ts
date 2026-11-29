import { admin, bank, check, hash } from "../_shared/enable-banking.ts";
import { syncOwner } from "../_shared/sync.ts";
type Session = { session_id:string; aspsp:{name:string;country:string}; access:{valid_until:string}; accounts:{
  uid:string; identification_hash:string; name?:string; product?:string; account_id?:{iban?:string}; currency?:string; cash_account_type?:string; credit_limit?:unknown;
}[] };
const page=(message:string,status=200)=>new Response("<!doctype html><meta charset=utf-8><title>Money Monkeys</title><h1>Money Monkeys</h1><p>"+message+"</p>",{status,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; frame-ancestors 'none'"}});
Deno.serve(async req=>{
  if(req.method!=="GET")return page("Method not allowed.",405);
  try{
    const params=new URL(req.url).searchParams;
    const state=params.get("state"),code=params.get("code");
    if(!state || state.length>200)return page("Invalid or expired consent. Start again.",400);
    const db=admin();
    // Atomic consume; only the authenticated initiator could create this unpredictable state.
    const pending=check(await db.from("bank_auth_states").delete().eq("state_hash",await hash(state)).gt("expires_at",new Date().toISOString()).select("user_id,aspsp_name").maybeSingle());
    if(!pending || !code || params.has("error"))return page("Consent was not completed. Return to Money Monkeys and retry.",400);
    const userId=pending.user_id;
    const session=await bank<Session>("/sessions",{code});
    if(session.aspsp.country!=="SE" || session.aspsp.name!==pending.aspsp_name || !session.session_id || !Number.isFinite(Date.parse(session.access.valid_until)))throw new Error("Session mismatch.");
    if(session.accounts.some(a=>!a.identification_hash||!a.uid))throw new Error("Missing stable account identity.");
    const old=check(await db.from("bank_connections").select("id,sync_until").eq("user_id",userId).eq("provider","enable-banking").eq("aspsp_name",session.aspsp.name).eq("aspsp_country","SE").maybeSingle());
    const token=crypto.randomUUID();
    const fields={session_id:session.session_id,status:"error",valid_until:session.access.valid_until,last_error:"Consent setup incomplete.",sync_token:token,sync_until:new Date(Date.now()+600000).toISOString()};
    const connection=old
      ? check(await db.from("bank_connections").update(fields).eq("user_id",userId).eq("id",old.id).or("sync_until.is.null,sync_until.lt."+new Date().toISOString()).select("id").single())
      : check(await db.from("bank_connections").insert({...fields,user_id:userId,provider:"enable-banking",aspsp_name:session.aspsp.name,aspsp_country:"SE"}).select("id").single());
    if(!connection)throw new Error("Connection busy.");
    const id=connection.id;
    try{
      check(await db.from("bank_accounts").update({active:false}).eq("user_id",userId).eq("connection_id",id));
      for(const a of session.accounts){
        const existing=check(await db.from("bank_accounts").select("id,include_balance").eq("user_id",userId).eq("connection_id",id).eq("account_hash",a.identification_hash).maybeSingle());
        const fields={external_uid:a.uid,name:(a.name||a.product||"Bank account").slice(0,500),iban_masked:a.account_id?.iban?"••••"+a.account_id.iban.slice(-4):null,currency:a.currency||"UNKNOWN",cash_account_type:a.cash_account_type??null,active:true,last_balance_ore:null,balance_at:null};
        if(existing)check(await db.from("bank_accounts").update(fields).eq("user_id",userId).eq("id",existing.id));
        else check(await db.from("bank_accounts").insert({...fields,user_id:userId,connection_id:id,account_hash:a.identification_hash,include_balance:a.currency==="SEK"&&a.cash_account_type==="CACC"&&!a.credit_limit}));
      }
      check(await db.from("bank_connections").update({status:"active",last_error:null}).eq("user_id",userId).eq("id",id).eq("sync_token",token));
    }finally{check(await db.from("bank_connections").update({sync_token:null,sync_until:null}).eq("user_id",userId).eq("id",id).eq("sync_token",token));}
    const result=await syncOwner(db,userId);
    return page(result.connections.some(c=>c.id===id&&c.status==="active")?"Bank connected and first sync completed. Return to Money Monkeys and refresh.":"Bank connected. First sync incomplete; return to Money Monkeys and retry Sync now.");
  }catch{return page("Consent or sync could not be completed. Return to Money Monkeys and check connection status.",502);}
});
