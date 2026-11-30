import { endpoint, owner, bank, check, HttpError, ProviderError } from "../_shared/enable-banking.ts";
endpoint(async(req,db)=>{
 const userId=await owner(req,db);
 const {connectionId}=await req.json();
 if(typeof connectionId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(connectionId))throw new HttpError(400,"Select a connection.");
 const token=crypto.randomUUID();
 const existing=check(await db.from("bank_connections").select("id,disconnected_at,sync_until").eq("user_id",userId).eq("id",connectionId).maybeSingle());
 if(!existing)throw new HttpError(404,"Connection not found.");
 if(existing.disconnected_at)return {disconnected:true,alreadyDisconnected:true};
 if(existing.sync_until&&Date.parse(existing.sync_until)>Date.now())throw new HttpError(409,"This bank is syncing. Try again after sync completes.");
 const session=check(await db.rpc("bank_stop_connection",{p_user_id:userId,p_connection_id:connectionId,p_token:token}));
 if(!session)return {disconnected:true,alreadyDisconnected:true};
 let providerClosed=false;
 try{
   await bank<unknown>("/sessions/"+encodeURIComponent(session),undefined,"DELETE");
   providerClosed=true;
 }catch(e){if(e instanceof ProviderError&&e.status===404)providerClosed=true;}
 finally{
   check(await db.from("bank_connections").update({sync_token:null,sync_until:null,last_error:providerClosed?null:"Sync stopped locally. Bank consent revocation could not be verified; revoke access in your bank if needed."}).eq("user_id",userId).eq("id",connectionId).eq("sync_token",token));
 }
 return {disconnected:true,providerClosed};
});
