import { endpoint, owner, cronAuthorized, check } from "../_shared/enable-banking.ts";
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
  return await syncOwner(db,await owner(req,db));
});
