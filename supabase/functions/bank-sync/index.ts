import { endpoint, owner, cronAuthorized, check, HttpError } from "../_shared/enable-banking.ts";
import { syncOwner } from "../_shared/sync.ts";
endpoint(async(req,db)=>{
  if(await cronAuthorized(req)){
    // Only the cron secret permits discovering owners. Each actual sync is owner scoped.
    const owners=new Set<string>();
    for(let offset=0;;offset+=200){
      const rows=check(await db.from("bank_connections").select("user_id").order("id").range(offset,offset+199))??[];
      for(const row of rows)owners.add(row.user_id);
      if(rows.length<200)break;
    }
    const results=[];
    for(const userId of owners){try{results.push(await syncOwner(db,userId));}catch{results.push({error:"Owner sync incomplete."});}}
    return {results};
  }
  const userId=await owner(req,db);
  const {connectionId}=await req.json();
  if(connectionId!==undefined&&(typeof connectionId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(connectionId)))throw new HttpError(400,"Select a connection.");
  return await syncOwner(db,userId,connectionId);
});
