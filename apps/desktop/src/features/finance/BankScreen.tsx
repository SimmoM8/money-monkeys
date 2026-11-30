import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createBankRepository, formatSek, filterSwedishBanks, bankConsentErrorMessage, type MoneyMonkeysClient, type Transaction, type Category, type BankChoice, type RecurringSuggestion } from "@money-monkeys/core";

type BankRepo=ReturnType<typeof createBankRepository>;
type Props={client:MoneyMonkeysClient;userId:string;today:string;busy:boolean;run:(operation:()=>Promise<void>)=>Promise<boolean>};
function ReviewRow({row,categories,busy,onSave}:{row:Transaction;categories:Category[];busy:boolean;onSave:(category:string,rule:boolean)=>void}) {
 const [category,setCategory]=useState(row.category);
 const [rule,setRule]=useState(false);
 return <article className="record"><div><strong>{row.counterparty||row.description}</strong><p>{row.transaction_date} · {formatSek(row.direction==="income"?row.amount_ore:-row.amount_ore)}</p><p className="muted">{row.raw_description}</p></div>
 <div><label>Category<select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c.id} value={c.key}>{c.name}</option>)}</select></label>
 <label><input type="checkbox" checked={rule} disabled={!row.counterparty||busy} onChange={e=>setRule(e.target.checked)}/>Remember counterparty as rule</label>
 <button disabled={busy} onClick={()=>onSave(category,rule)}>Categorise</button></div></article>;
}
export default function BankScreen({client,userId,today,busy,run}:Props){
 const repo=useMemo(()=>createBankRepository(client,userId),[client,userId]);
 const [status,setStatus]=useState<Awaited<ReturnType<BankRepo["status"]>>|null>(null);
 const [banks,setBanks]=useState<BankChoice[] | null>(null);
 const [bankSearch,setBankSearch]=useState("");
 const [review,setReview]=useState<Transaction[]>([]);
 const [categories,setCategories]=useState<Category[]>([]);
 const [suggestions,setSuggestions]=useState<RecurringSuggestion[]>([]);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const refresh=useCallback(async()=>{
   setLoading(true);setError("");
   try{const [state,items,cats,ideas]=await Promise.all([repo.status(),repo.reviewList(),repo.categories(),repo.suggestions()]);
     setStatus(state);setReview(items);setCategories(cats);setSuggestions(ideas);
   }catch{setError("Could not load bank data. Check the v2 migration.");}finally{setLoading(false);}
 },[repo]);
 useEffect(()=>{void refresh();},[refresh]);
 async function perform(operation:()=>Promise<void>){setError("");setMessage("");await run(operation);await refresh();}
 async function list(){setLoading(true);setError("");try{setBanks(await repo.listBanks());setBankSearch("");}catch{setError("Could not load Swedish banks. Check Enable Banking setup.");}finally{setLoading(false);}}
 async function connect(name:string){
   setLoading(true);setError("");setMessage("");try{const result=await repo.connect(name);
     if(isTauri())await invoke("open_bank_consent",{url:result.url});
     else if(!window.open(result.url,"_blank","noopener,noreferrer"))setMessage("Open this bank from the installed app if your browser blocks popups.");
     setMessage("Complete consent in your browser, then refresh.");
   }catch(reason){setError(bankConsentErrorMessage(reason));}finally{setLoading(false);}
 }
 const disabled=busy||loading;
 const visibleBanks=filterSwedishBanks(banks??[],status?.connections??[],bankSearch);
 return <section><div className="section-heading"><div><h2>Bank</h2><p className="muted">Read-only Enable Banking · Swedish accounts</p></div>
 <div className="actions"><button disabled={disabled} onClick={()=>void list()}>Connect bank / renew consent</button><button disabled={disabled} onClick={()=>void perform(async()=>{const result=await repo.sync();setMessage((result.reconciliation?.error||result.connections.some(c=>c.status!=="active"||c.skipped>0))?"Sync completed with warnings. Review connection status.":result.balanceUpdated?"Sync completed; balance updated.":"Sync completed; no complete selected balance.");})}>Sync now</button><button className="secondary" disabled={disabled} onClick={()=>void refresh()}>Refresh</button></div></div>
 {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status">{message}</p>}
 {banks!==null&&<section aria-label="Sweden"><h3>Sweden</h3>
 <label>Search banks<input type="search" value={bankSearch} placeholder="Search Swedish banks" onChange={e=>setBankSearch(e.target.value)}/></label>
 <div className="record-list">{visibleBanks.map(b=><article className="record" key={b.name}><strong>{b.name}</strong><button disabled={disabled} onClick={()=>void connect(b.name)}>Connect</button></article>)}</div>
 {visibleBanks.length===0&&<p className="muted" role="status">No matching Swedish banks.</p>}</section>}
 <h3>Connections</h3>{status?.connections.length===0&&<p className="muted">No linked accounts.</p>}
 {status?.connections.map(c=><article className="record" key={c.id}><div><strong>{c.aspsp_name}</strong><p>{c.status} · consent until {c.valid_until.slice(0,10)}</p><p className="muted">Last sync: {c.last_synced_at??"Never"}</p>{c.last_error&&<p className="error">{c.last_error}</p>}</div></article>)}
 <h3>Accounts</h3>{status?.accounts.map(a=><article className="record" key={a.id}><div><strong>{a.name} {a.iban_masked}</strong><p>{a.active?"Active":"Inactive"} · {a.currency} · {a.last_balance_ore===null?"Balance unavailable":formatSek(a.last_balance_ore)}</p><p className="muted">{a.balance_at??"Not synced"}</p></div>
 <label><input type="checkbox" checked={a.include_balance} disabled={disabled||a.currency!=="SEK"} onChange={e=>void perform(()=>repo.includeAccount(a.id,e.target.checked))}/>Include in available balance</label></article>)}
 <p className="muted">Only include accounts whose available funds you can spend. Credit limits are not cash. Sync again after changing selection.</p>
 <h3>Needs review ({review.length})</h3>{review.map(row=><ReviewRow key={row.id} row={row} categories={categories} busy={disabled} onSave={(cat,rule)=>void perform(async()=>{await repo.review(row.id,cat,rule);})}/>)}
 <h3>Recurring suggestions ({suggestions.length})</h3>{suggestions.map(s=><article className="record" key={s.id}><div><strong>{s.name}</strong><p>{s.kind} · {formatSek(s.amountOre)} / {s.cycle} · {s.evidence.length} matching payments</p></div><button disabled={disabled} onClick={()=>void perform(async()=>{await repo.accept(s.id,today);})}>Accept</button></article>)}
 <p className="muted">Suggestions are estimates. Check existing bills and commitments before accepting to avoid duplicates.</p>
 </section>;
}
