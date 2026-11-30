import { requireBankConsentUrl } from "../../../packages/core/src/bank-consent.ts";
import { consentTarget, personalAuthMethod } from "../../../packages/core/src/bank-lifecycle.ts";
import { endpoint, owner, banks, bank, secret, hash, check, HttpError } from "../_shared/enable-banking.ts";
endpoint(async(req,db)=>{
 const userId=await owner(req,db);
 const {name,connectionId,defaultAuth}=await req.json();
 if(typeof name!=="string"||!name.trim()||(connectionId!==undefined&&typeof connectionId!=="string"))throw new HttpError(400,"Select a bank.");
 const aspsp=(await banks()).find(a=>a.name===name);
 if(!aspsp)throw new HttpError(400,"Bank not available.");
 const existing=check(await db.from("bank_connections").select("id,aspsp_name,aspsp_country,status,valid_until,disconnected_at,consent_revision,sync_until").eq("user_id",userId).eq("provider","enable-banking").eq("aspsp_country","SE").eq("aspsp_name",name))??[];
 let target;
 try{target=consentTarget(existing,name,connectionId);}
 catch(e){throw new HttpError(409,e instanceof Error?e.message:"Connection not found.");}
 if(existing.some(c=>c.id===target.connectionId&&c.sync_until&&Date.parse(c.sync_until)>Date.now()))throw new HttpError(409,"This bank is syncing. Try again after sync completes.");
 const state=crypto.randomUUID()+crypto.randomUUID();
 const redirect=secret("BANK_REDIRECT_URL");
 if(new URL(redirect).protocol!=="https:")throw new Error("Invalid redirect.");
 const seconds=Math.min(90*86400,aspsp.maximum_consent_validity||90*86400);
 const valid_until=new Date(Date.now()+seconds*1000).toISOString();
 // Starting consent must not update a connection, deactivate accounts, or revoke a session.
 const authMethod=defaultAuth===true?undefined:personalAuthMethod(aspsp.auth_methods);
 const data=await bank<{url:string}>("/auth",{access:{valid_until},aspsp:{name,country:"SE"},state,redirect_url:redirect,psu_type:"personal",...(authMethod?{auth_method:authMethod}:{})});
 let url:string;
 try{url=requireBankConsentUrl(data.url);}catch{throw new HttpError(502,"Invalid bank authorization URL.");}
 check(await db.from("bank_auth_states").delete().eq("user_id",userId).lt("expires_at",new Date().toISOString()));
 check(await db.from("bank_auth_states").insert({state_hash:await hash(state),user_id:userId,aspsp_name:name,intent:target.connectionId?"renew":"add",connection_id:target.connectionId,expected_revision:target.revision,expires_at:new Date(Date.now()+20*60000).toISOString()}));
 return {url,validUntil:valid_until};
});
