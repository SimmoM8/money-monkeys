import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createBankRepository, formatSek, filterSwedishBanks, bankConsentErrorMessage, addableBanks, bankMark, connectionPresentation,
 type MoneyMonkeysClient, type Transaction, type Category, type BankChoice, type RecurringSuggestion, type BankConnection } from "@money-monkeys/core";

type BankRepo=ReturnType<typeof createBankRepository>;
type Props={client:MoneyMonkeysClient;userId:string;today:string;busy:boolean;run:(operation:()=>Promise<void>)=>Promise<boolean>};
const dateLabel=(date:string|null|undefined)=>date?new Intl.DateTimeFormat("sv-SE",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Stockholm"}).format(new Date(date)):"Not yet synced";
function Mark({name}:{name:string}){const mark=bankMark(name);return <span aria-hidden="true" className={"bank-mark "+mark.brand}>{mark.text}</span>;}
function ReviewRow({row,categories,busy,onSave}:{row:Transaction;categories:Category[];busy:boolean;onSave:(category:string,rule:boolean)=>void}){
 const [category,setCategory]=useState(row.category),[rule,setRule]=useState(false);
 return <article className="record"><div><strong>{row.counterparty||row.description}</strong><p className="muted">{row.transaction_date} · {formatSek(row.direction==="income"?row.amount_ore:-row.amount_ore)}</p></div><div className="bank-review-controls">
 <label>Category<select value={category} disabled={busy} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c.id} value={c.key}>{c.name}</option>)}</select></label>
 <label className="check-label"><input type="checkbox" checked={rule} disabled={!row.counterparty||busy} onChange={e=>setRule(e.target.checked)}/>Remember counterparty</label>
 <button disabled={busy} onClick={()=>onSave(category,rule)}>Categorise</button></div></article>;
}
export default function BankScreen({client,userId,today,busy,run}:Props){
 const repo=useMemo(()=>createBankRepository(client,userId),[client,userId]);
 const [status,setStatus]=useState<Awaited<ReturnType<BankRepo["status"]>>|null>(null);
 const [banks,setBanks]=useState<BankChoice[]|null>(null),[search,setSearch]=useState(""),[defaultAuth,setDefaultAuth]=useState(false);
 const [review,setReview]=useState<Transaction[]>([]),[categories,setCategories]=useState<Category[]>([]),[suggestions,setSuggestions]=useState<RecurringSuggestion[]>([]);
 const [loading,setLoading]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[pending,setPending]=useState<string|null>(null);
 const [consentUrl,setConsentUrl]=useState<string|null>(null);
 const [confirmDisconnect,setConfirmDisconnect]=useState<BankConnection|null>(null);
 const addButton=useRef<HTMLButtonElement>(null),searchField=useRef<HTMLInputElement>(null),cancelButton=useRef<HTMLButtonElement>(null);
 const refresh=useCallback(async()=>{
   setLoading(true);setError("");
   try{const state=await repo.status();setStatus(state);}
   catch{setError("Could not load connections. Check your connection and refresh.");}
   try{const [items,cats,ideas]=await Promise.all([repo.reviewList(),repo.categories(),repo.suggestions()]);setReview(items);setCategories(cats);setSuggestions(ideas);}
   catch{setError(previous=>previous||"Connections loaded, but review information could not be refreshed.");}
   finally{setLoading(false);}
 },[repo]);
 useEffect(()=>{void refresh();},[refresh]);
 useEffect(()=>{if(banks!==null)searchField.current?.focus();},[banks]);
 useEffect(()=>{if(confirmDisconnect)cancelButton.current?.focus();},[confirmDisconnect]);
 async function perform(key:string,operation:()=>Promise<void>){setPending(key);setError("");setMessage("");try{await run(operation);await refresh();}finally{setPending(null);}}
 async function list(){setLoading(true);setError("");try{setBanks(await repo.listBanks());setSearch("");}catch(reason){setError(bankConsentErrorMessage(reason));}finally{setLoading(false);}}
 async function consent(name:string,connection?:BankConnection){
   setPending(connection?.id??"add");setError("");setMessage("");
   try{const result=connection?await repo.renew(connection,defaultAuth):await repo.connect(name,defaultAuth);
     if(isTauri())await invoke("open_bank_consent",{url:result.url});
     else setConsentUrl(result.url);
     setBanks(null);setMessage(isTauri()?"Consent opened in your default browser. Complete BankID there, then refresh here.":"Open the secure consent link below, then return and refresh.");
   }catch(reason){setError(bankConsentErrorMessage(reason));}finally{setPending(null);}
 }
 async function sync(id?:string){await perform(id??"all",async()=>{const result=await repo.sync(id);setMessage(result.reconciliation?.error||result.connections.some(c=>c.status!=="active"||c.skipped>0||!!c.error)?"Sync completed with warnings. Check the connection cards and Review.":result.balanceUpdated?"Sync complete. Available balance refreshed.":"Sync complete. Some selected balances are not yet current.");});}
 const disabled=busy||loading||pending!==null;
 const connections=status?.connections??[];
 const visible=filterSwedishBanks(addableBanks(banks??[],connections),connections,search);
 const connected=connections.filter(c=>!c.disconnected_at);
 return <section className="bank-page" aria-labelledby="bank-title">
 <div className="section-heading page-intro"><div><p className="eyebrow">MONEY SOURCES</p><h2 id="bank-title">Banks & accounts</h2><p className="muted">Read-only connections. Your money stays in your bank.</p></div><div className="actions"><button ref={addButton} disabled={disabled||!status} onClick={()=>void list()}>+ Add bank</button><button className="secondary" disabled={disabled||!connected.length} onClick={()=>void sync()}>Sync all</button><button className="quiet" disabled={disabled} onClick={()=>void refresh()}>Refresh</button></div></div>
 {consentUrl&&<div className="notice"><a href={consentUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={()=>setConsentUrl(null)}>Open bank consent in a new tab</a><button className="quiet" onClick={()=>setConsentUrl(null)}>Cancel</button></div>}
 {error&&<div role="alert" className="notice error">{error}</div>}{message&&<div role="status" className="notice">{message}</div>}
 <div className="bank-browser-note"><strong>Secure consent in your browser</strong><p className="muted">BankID opens in your default browser. If Handelsbanken shows a blank page in Safari, temporarily set Chrome as your default browser and try again. Adding a bank does not renew another bank.</p><label className="check-label"><input type="checkbox" checked={defaultAuth} onChange={e=>setDefaultAuth(e.target.checked)} disabled={disabled}/>Use bank’s default sign-in method instead</label></div>
 {banks!==null&&<section className="bank-picker" aria-label="Add a bank in Sweden" onKeyDown={e=>{if(e.key==="Escape"){setBanks(null);addButton.current?.focus();}}}><div className="section-heading"><div><h3>Add a bank</h3><p className="muted">Sweden · Already linked banks are managed below</p></div><button className="quiet" disabled={disabled} onClick={()=>{setBanks(null);addButton.current?.focus();}}>Close</button></div>
 <label>Search Swedish banks<input ref={searchField} type="search" value={search} placeholder="Bank name" onChange={e=>setSearch(e.target.value)}/></label>
 <div className="bank-picker-list">{visible.map(b=><button className="bank-choice" key={b.name} disabled={disabled} onClick={()=>void consent(b.name)}><Mark name={b.name}/><span>{b.name}</span><span className="muted">Connect →</span></button>)}</div>
 {!visible.length&&<p className="empty">No new Swedish banks match your search.</p>}</section>}
 <div className="section-heading bank-section-title"><h3>Connections <span className="count">{connected.length}</span></h3>{loading&&<span role="status" className="muted">Refreshing…</span>}</div>
 {!status&&!loading&&<div className="empty">Connection data unavailable. Refresh to try again.</div>}
 {status&&!connections.length&&<div className="empty bank-empty"><h3>Connect your first bank</h3><p>Choose Handelsbanken, Klarna or another supported Swedish bank.</p><button disabled={disabled} onClick={()=>void list()}>Add bank</button></div>}
 <div className="bank-grid">{connections.map(c=>{
   const presentation=connectionPresentation(c,new Date());
   const accounts=(status?.accounts??[]).filter(a=>a.connection_id===c.id&&!a.merged_into_account_id);
   const aliases=(status?.accounts??[]).filter(a=>a.connection_id===c.id&&a.merged_into_account_id);
   return <article className="bank-card" key={c.id}>
    <header className="bank-card-head"><Mark name={c.aspsp_name}/><div className="bank-card-name"><h3>{c.aspsp_name}</h3><p className="muted">{accounts.filter(a=>a.active).length} active accounts · Sweden</p></div><span className="state-chip" data-tone={presentation.tone}>{presentation.label}</span></header>
    <div className="bank-meta"><div><span>Last synced</span><strong>{dateLabel(c.last_synced_at)}</strong></div><div><span>Consent expires</span><strong>{dateLabel(c.valid_until)}{presentation.renewSoon?" · Renew soon":""}</strong></div></div>
    {c.last_error&&<p className="notice error" role="status">{c.last_error}</p>}
    <div className="account-list">{!accounts.length&&<p className="muted">No account details available yet.</p>}{accounts.map(a=><div className="bank-account" key={a.id}><div><strong>{a.name}</strong><p className="muted">{a.iban_masked??a.currency} · {a.active?"Current consent":"Historical account"}</p><label className="check-label"><input type="checkbox" checked={a.include_balance} disabled={disabled||(!a.active&&!a.include_balance)||a.currency!=="SEK"||!!c.disconnected_at} onChange={e=>void perform(c.id,()=>repo.includeAccount(a.id,e.target.checked))}/>Include in available cash</label></div><div className="bank-account-amount"><strong>{a.currency==="SEK"&&a.last_balance_ore!==null?formatSek(a.last_balance_ore):"—"}</strong><p className="muted">{a.active&&a.balance_at?"As of "+dateLabel(a.balance_at):"Not current"}</p>{a.reported_booked_balance_ore!=null&&a.currency==="SEK"&&<p className="muted">Booked {formatSek(a.reported_booked_balance_ore)}</p>}</div></div>)}</div>
    {!!aliases.length&&<details><summary>{aliases.length} historical account aliases retained</summary>{aliases.map(a=><p className="muted" key={a.id}>{a.name} {a.iban_masked} · History retained</p>)}</details>}
    <footer className="actions bank-actions"><button disabled={disabled||!presentation.canSync} onClick={()=>void sync(c.id)}>{pending===c.id?"Working…":"Sync"}</button><button className="secondary" disabled={disabled} onClick={()=>void consent(c.aspsp_name,c)}>{presentation.renewLabel}</button>{presentation.canDisconnect&&<button className="quiet danger" disabled={disabled} onClick={()=>setConfirmDisconnect(c)}>Disconnect</button>}</footer>
   </article>;
 })}</div>
 {confirmDisconnect&&<div className="confirmation-panel notice" role="alertdialog" aria-labelledby="disconnect-title" aria-describedby="disconnect-desc" onKeyDown={e=>{if(e.key==="Escape"){setConfirmDisconnect(null);addButton.current?.focus();}}}><h3 id="disconnect-title">Disconnect {confirmDisconnect.aspsp_name}?</h3><p id="disconnect-desc">Future sync stops for this bank only. Imported transactions and account history stay in Money Monkeys. Available cash may change after the next sync.</p><div className="actions"><button ref={cancelButton} className="secondary" onClick={()=>{setConfirmDisconnect(null);addButton.current?.focus();}}>Cancel</button><button disabled={disabled} onClick={()=>{const target=confirmDisconnect;setConfirmDisconnect(null);void perform(target.id,async()=>{const result=await repo.disconnect(target.id);setMessage(result.providerClosed===false?"Sync stopped. Bank consent revocation could not be verified; check your bank.":"Bank disconnected. History retained.");});}}>Disconnect bank</button></div></div>}
 <p className="muted">Available balances are snapshots, not credit limits. Include only spendable SEK accounts; refresh after changing selection.</p>
 <details className="overview-panel bank-secondary"><summary>Uncategorised transactions <span className="count">{review.length}</span></summary>{!review.length&&<p className="muted">Nothing to categorise.</p>}{review.map(row=><ReviewRow key={row.id} row={row} categories={categories} busy={disabled} onSave={(cat,rule)=>void perform("review",async()=>{await repo.review(row.id,cat,rule);})}/>)}</details>
 <details className="overview-panel bank-secondary"><summary>Recurring suggestions <span className="count">{suggestions.length}</span></summary>{!suggestions.length&&<p className="muted">No new recurring patterns.</p>}{suggestions.map(s=><article className="record" key={s.id}><div><strong>{s.name}</strong><p className="muted">{s.kind} · {formatSek(s.amountOre)} / {s.cycle}</p></div><button disabled={disabled} onClick={()=>void perform("suggestion",async()=>{await repo.accept(s.id,today);})}>Accept</button></article>)}</details>
 </section>;
}
