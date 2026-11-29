import { endpoint, owner, banks } from "../_shared/enable-banking.ts";
endpoint(async(req,db)=>{await owner(req,db);return {aspsps:await banks()};});
