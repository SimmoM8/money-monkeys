import { bank, check, hash, ProviderError, type Admin } from "./enable-banking.ts";
import { bankAmountOre, mapBankTransaction, deduplicateBankRows, type BankTransaction, type BankRule, type BankCategory } from "../../../packages/core/src/bank.ts";

import { selectSyncConnections } from "../../../packages/core/src/bank-lifecycle.ts";
import { reconcileOwner } from "./reconcile.ts";
import { isKlarnaCashAccount } from "../../../packages/core/src/reconciliation.ts";
import { transactionHistoryRequest, transactionPages, completedHistoryMetadata, type ConnectionMetadata, type TransactionPage } from "./transaction-history.ts";

type Connection = { disconnected_at:string|null; aspsp_name:string; id:string; user_id:string; session_id:string; status:string; valid_until:string; last_synced_at:string|null };
type Account = { name:string; cash_account_type:string|null; last_transaction_sync_at:string|null; id:string; external_uid:string; currency:string; include_balance:boolean };
type Balance = { balance_type:string; balance_amount:{currency:string;amount:string} };
async function pages<T>(fetchPage:(offset:number)=>PromiseLike<{data:T[]|null;error:unknown}>):Promise<T[]> {
  const rows:T[]=[];
  for(let offset=0;;offset+=200) {
    const data=check(await fetchPage(offset))??[];
    rows.push(...data); if(data.length<200)return rows;
  }
}
export async function syncOwner(db:Admin,userId:string,connectionId?:string) {
  const connections=await pages<Connection>(offset=>db.from("bank_connections").select("id,user_id,aspsp_name,session_id,status,valid_until,last_synced_at,disconnected_at").eq("user_id",userId).order("id").range(offset,offset+199));
  const targets=selectSyncConnections(connections,connectionId);
  const results:{id:string;status:string;imported:number;skipped:number;error?:string}[]=[];
  const now=new Date();
  const rules=await pages<BankRule>(offset=>db.from("categorisation_rules").select("id,match_pattern,category_id,priority").eq("user_id",userId).order("id").range(offset,offset+199));
  const categories=await pages<BankCategory>(offset=>db.from("categories").select("id,key").eq("user_id",userId).order("id").range(offset,offset+199));
  for(const connection of targets) {
    const id=connection.id;
    if(connection.status==="setup_failed"){results.push({id,status:"setup_failed",imported:0,skipped:0,error:"Reconnect to complete account setup."});continue;}
    if(connection.status==="expired" || Date.parse(connection.valid_until)<=now.getTime()) {
      check(await db.from("bank_connections").update({status:"expired",last_error:"Reconsent required."}).eq("user_id",userId).eq("id",id).eq("session_id",connection.session_id).is("disconnected_at",null));
      results.push({id,status:"expired",imported:0,skipped:0}); continue;
    }
    const token=crypto.randomUUID();
    const claimed=check(await db.from("bank_connections").update({sync_token:token,sync_until:new Date(Date.now()+600000).toISOString()})
      .eq("user_id",userId).eq("id",id).eq("session_id",connection.session_id).is("disconnected_at",null).neq("status","setup_failed").or("sync_until.is.null,sync_until.lt."+new Date().toISOString()).select("id,metadata"));
    if(!claimed?.length){results.push({id,status:"busy",imported:0,skipped:0});continue;}
    // Read metadata from the claimed row, not the pre-lease connection snapshot.
    const metadata:ConnectionMetadata=claimed[0]!.metadata??{};
    let imported=0,skipped=0,identityWarning=false;
    try {
      // Learn provider alternative hashes before importing, so previously renewed accounts can be repaired without fresh consent.
      try {
        const session=await bank<{accounts_data?:{uid:string;identification_hash:string;identification_hashes?:string[]}[]}>("/sessions/"+encodeURIComponent(connection.session_id));
        for(const account of session.accounts_data??[]){
          if(!account.uid||!account.identification_hash)continue;
          check(await db.rpc("bank_enrich_account_identity",{p_user_id:userId,p_connection_id:id,p_token:token,p_uid:account.uid,p_hashes:[...new Set([account.identification_hash,...(account.identification_hashes??[])])]}));
        }
      }catch{identityWarning=true;}
      const accounts=await pages<Account>(offset=>db.from("bank_accounts").select("id,external_uid,name,cash_account_type,currency,include_balance,last_transaction_sync_at").eq("user_id",userId).eq("connection_id",id).eq("active",true).is("merged_into_account_id",null).order("id").range(offset,offset+199));
      let completedAccounts=0,fetchedFullHistory=false;
      for(const account of accounts) {
        const request=transactionHistoryRequest(now,metadata,account.last_transaction_sync_at);
        const aliases=await pages<{id:string}>(offset=>db.from("bank_accounts").select("id").eq("user_id",userId).eq("connection_id",id).eq("merged_into_account_id",account.id).order("id").range(offset,offset+199));
        const accountIds=[account.id,...aliases.map(a=>a.id)];
        if(account.currency!=="SEK"){
          check(await db.from("review_items").upsert({user_id:userId,item_key:"import_gap:currency:"+account.id,type:"import_gap",transaction_ids:[],question:"Non-SEK bank account is outside the SEK ledger. Verify coverage.",suggestion:{accountId:account.id,currency:account.currency},blocking:true},{onConflict:"user_id,item_key",ignoreDuplicates:true}));
          continue;
        }
        const path="/accounts/"+encodeURIComponent(account.external_uid);
        const klarnaCashAccount=isKlarnaCashAccount(connection.aspsp_name,account);
        const balances=await bank<{balances:Balance[]}>(path+"/balances");
        const selected=["ITAV","CLAV"].map(type=>balances.balances.find(b=>b.balance_type===type && b.balance_amount.currency==="SEK")).find(Boolean);
        const booked=["ITBD","CLBD"].map(type=>balances.balances.find(b=>b.balance_type===type && b.balance_amount.currency==="SEK")).find(Boolean);
        check(await db.from("bank_accounts").update({reported_booked_balance_ore:booked?bankAmountOre(booked.balance_amount.amount):null,booked_balance_at:booked?new Date().toISOString():null,last_balance_ore:selected?bankAmountOre(selected.balance_amount.amount):null,balance_at:selected?new Date().toISOString():null}).eq("user_id",userId).eq("id",account.id));
        const gaps=new Map<string,{count:number;observation:Record<string,unknown>}>();
        for await(const data of transactionPages<BankTransaction>(request.params,params=>bank<TransactionPage<BankTransaction>>(path+"/transactions?"+params.toString()))) {
          const mapped=[];
          for(const tx of data.transactions){
            let row;
            try{row=mapBankTransaction(tx,userId,account.id,rules,categories,connection.aspsp_name,klarnaCashAccount);}
            catch{row=null;}
            if(row){mapped.push(row);continue;}
            if(tx.status!=="BOOK")continue;
            skipped++;
            // Preserve a bounded observation and its multiplicity rather than invent a stable bank ID.
            const observation={accountId:account.id,amount:tx.transaction_amount?.amount??null,currency:tx.transaction_amount?.currency??null,direction:tx.credit_debit_indicator,date:tx.booking_date??tx.value_date??tx.transaction_date??null,description:(tx.remittance_information??[]).join(" ").slice(0,500)};
            const key=await hash(JSON.stringify(observation));
            const previous=gaps.get(key);
            gaps.set(key,{count:(previous?.count??0)+1,observation});
          }
          // Conflicting rows for one stable reference are not interchangeable, even within a page.
          const byReference=new Map<string,typeof mapped>();
          for(const row of mapped){const group=byReference.get(row.external_id)??[];group.push(row);byReference.set(row.external_id,group);}
          const conflicting=new Set<string>();
          for(const [reference,group] of byReference){
            const first=group[0]!;
            if(group.every(row=>row.amount_ore===first.amount_ore&&row.direction===first.direction&&row.transaction_date===first.transaction_date))continue;
            conflicting.add(reference);
            const observation={accountId:account.id,entries:group.map(row=>({amountOre:row.amount_ore,direction:row.direction,date:row.transaction_date,description:row.description})).slice(0,32),observationsInFetch:group.length};
            check(await db.from("review_items").upsert({user_id:userId,item_key:"import_gap:conflicting_reference:"+account.id+":"+await hash(reference),type:"import_gap",transaction_ids:[],question:"The same booked reference has conflicting amounts, dates or directions. Verify the statement; no new entry was guessed.",suggestion:observation,blocking:true},{onConflict:"user_id,item_key"}));
            skipped+=group.length;
          }
          const rows=deduplicateBankRows(mapped.filter(row=>!conflicting.has(row.external_id)));
          // Persist observations before advancing the checkpoint, including when a later page fails.
          for(const [key,gap] of gaps){
            check(await db.from("review_items").upsert({user_id:userId,item_key:"import_gap:"+account.id+":"+key,type:"import_gap",transaction_ids:[],question:"A booked provider observation could not be imported safely. Check its reference, amount and statement.",suggestion:{...gap.observation,observationsInFetch:gap.count},blocking:true},{onConflict:"user_id,item_key"}));
          }
          // Flag changed booked evidence instead of overwriting or silently discarding corrections.
          const knownReferences=new Set<string>();
          for(let offset=0;offset<rows.length;offset+=200){
            const group=rows.slice(offset,offset+200);
            const previous=check(await db.from("transactions").select("id,external_id,amount_ore,direction,transaction_date").eq("user_id",userId).in("bank_account_id",accountIds).in("external_id",group.map(row=>row.external_id)))??[];
            for(const row of group){
              const old=previous.find(p=>p.external_id===row.external_id);
              if(old)knownReferences.add(row.external_id);
              if(!old||old.amount_ore===row.amount_ore&&old.direction===row.direction&&old.transaction_date===row.transaction_date)continue;
              const observation={accountId:account.id,previousAmountOre:old.amount_ore,observedAmountOre:row.amount_ore,previousDate:old.transaction_date,observedDate:row.transaction_date,previousDirection:old.direction,observedDirection:row.direction};
              check(await db.from("review_items").upsert({user_id:userId,item_key:"import_gap:correction:"+old.id+":"+await hash(JSON.stringify(observation)),type:"import_gap",transaction_ids:[old.id],question:"Provider returned changed evidence for an existing booked reference. Verify against the statement before recording a correction.",suggestion:observation,blocking:true},{onConflict:"user_id,item_key",ignoreDuplicates:true}));
              skipped++;
            }
          }
          // Ignore already imported rows, preserving user categories and settlement links.
          const newRows=rows.filter(row=>!knownReferences.has(row.external_id));
          for(let offset=0;offset<newRows.length;offset+=200) {
            const saved=check(await db.from("transactions").upsert(newRows.slice(offset,offset+200),{onConflict:"user_id,bank_account_id,external_id",ignoreDuplicates:true}).select("id"));
            imported+=saved?.length??0;
          }
        }
        check(await db.from("bank_accounts").update({last_transaction_sync_at:now.toISOString()}).eq("user_id",userId).eq("id",account.id));
        completedAccounts++;
        fetchedFullHistory ||= request.fullHistory;
      }
      // A failure above leaves the marker untouched, so the next sync retries the backfill.
      const historyMetadata=completedHistoryMetadata(metadata,now,accounts.length,completedAccounts,fetchedFullHistory);
      const finished=check(await db.from("bank_connections").update({...(historyMetadata?{metadata:historyMetadata}:{}),status:"active",last_synced_at:now.toISOString(),last_error:skipped?"Some booked entries need statement verification. See Review.":identityWarning?"Account identity verification could not complete. Retry sync before relying on duplicate checks.":null}).eq("user_id",userId).eq("id",id).eq("sync_token",token).select("id"));
      if(finished?.length!==1)throw new Error("Bank sync lease changed.");
      results.push({id,status:"active",imported,skipped,...(identityWarning?{error:"Account identity verification incomplete."}:{})});
    } catch(e) {
      const status="error";
      const error=e instanceof ProviderError?e.message:"Sync incomplete; retry from previous checkpoint.";
      check(await db.from("bank_connections").update({status,last_error:error}).eq("user_id",userId).eq("id",id).eq("sync_token",token));
      results.push({id,status,imported,skipped,error});
    } finally {
      check(await db.from("bank_connections").update({sync_token:null,sync_until:null}).eq("user_id",userId).eq("id",id).eq("sync_token",token));
    }
  }
  // Never publish a partial aggregate or count unselected credit balances.
  const latest=await pages<{id:string;status:string;disconnected_at:string|null;valid_until:string;sync_until:string|null}>(offset=>db.from("bank_connections").select("id,status,disconnected_at,valid_until,sync_until").eq("user_id",userId).order("id").range(offset,offset+199));
  const selected=await pages<{last_balance_ore:number|null;balance_at:string|null;connection_id:string;active:boolean}>(offset=>db.from("bank_accounts").select("last_balance_ore,balance_at,connection_id,active").eq("user_id",userId).eq("include_balance",true).eq("currency","SEK").is("merged_into_account_id",null).order("id").range(offset,offset+199));
  // A scoped sync may combine other selected banks' fresh snapshots; never claim an old or disconnected bank balance is current.
  const relevant=selected.filter(a=>!latest.find(c=>c.id===a.connection_id)?.disconnected_at);
  const complete=relevant.length>0 && results.some(r=>r.status==="active") && relevant.every(a=>{
    const c=latest.find(c=>c.id===a.connection_id);
    const attempted=results.find(r=>r.id===a.connection_id);
    return a.active&&a.last_balance_ore!==null&&!!a.balance_at&&!!c&&c.status==="active"&&Date.parse(c.valid_until)>now.getTime()&&(!c.sync_until||Date.parse(c.sync_until)<=Date.now())
      &&(attempted?attempted.status==="active"&&Date.parse(a.balance_at)>=now.getTime():!!connectionId&&Date.parse(a.balance_at)>=now.getTime()-3600000);
  });
  if(complete){
    const sum=relevant.reduce((s,a)=>s+BigInt(a.last_balance_ore!),0n);
    if(sum>BigInt(Number.MAX_SAFE_INTEGER)||sum < -BigInt(Number.MAX_SAFE_INTEGER))throw new Error("Balance exceeds safe range.");
    check(await db.from("current_balances").upsert({user_id:userId,amount_ore:Number(sum),balance_source:"bank",bank_balance_at:relevant.map(a=>a.balance_at!).sort()[0],bank_balance_stale:false},{onConflict:"user_id"}));
  }
  if(!complete)check(await db.from("current_balances").update({bank_balance_stale:true}).eq("user_id",userId).eq("balance_source","bank"));
  let reconciliation:unknown;
  try {
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
    const aliasDuplicates=check(await db.rpc("bank_reconcile_aliases",{p_user_id:userId}));
    const result=await reconcileOwner(db,userId,today);
    reconciliation={...(result??{}),aliasDuplicates};
  } catch {
    // Imports are already committed. Do not claim the reconciliation succeeded.
    reconciliation={error:"Reconciliation incomplete; run reconcile again before relying on totals."};
  }
  return {connections:results,balanceUpdated:complete,reconciliation};
}
