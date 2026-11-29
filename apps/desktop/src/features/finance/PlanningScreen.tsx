import { useCallback, useEffect, useMemo, useState } from "react";
import { createDataAccess, planningDraft, editablePlanningData, PLANNING_TABLES, type PlanningTable, type DataRow, type MoneyMonkeysClient } from "@money-monkeys/core";
export default function PlanningScreen({client,userId,busy}:{client:MoneyMonkeysClient;userId:string;busy:boolean}){
 const access=useMemo(()=>createDataAccess(client,userId),[client,userId]);
 const [table,setTable]=useState<PlanningTable>("plans");
 const [rows,setRows]=useState<DataRow[]>([]);
 const [editing,setEditing]=useState<string|null>(null);
 const [draft,setDraft]=useState("");
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{setRows(await access.read(table));}catch{setError("Could not load planning records.");}finally{setLoading(false);}},[access,table]);
 useEffect(()=>{setRows([]);setEditing(null);void refresh();},[refresh]);
 async function save(){setLoading(true);setError("");try{await access.write(table,JSON.parse(draft),editing==="new"?undefined:editing??undefined);setEditing(null);await refresh();}catch(e){setError(e instanceof Error?e.message:"Could not save record.");}finally{setLoading(false);}}
 const disabled=busy||loading;
 return <section><h2>Planning</h2><p className="muted">Shared records for you and Grok. Markdown is displayed as plain text; JSON editor exposes editable fields only.</p>
 <div className="actions">{PLANNING_TABLES.map(t=><button key={t} aria-pressed={t===table} disabled={disabled} onClick={()=>setTable(t)}>{t.replace("_"," ")}</button>)}</div>
 <button disabled={disabled} onClick={()=>{setEditing("new");setDraft(JSON.stringify(planningDraft(table),null,2));}}>Add {table}</button>
 <button className="secondary" disabled={disabled} onClick={()=>void refresh()}>Refresh</button>
 {error&&<p className="error" role="alert">{error}</p>}
 {editing&&<div className="finance-form"><label>Editable JSON<textarea rows={12} value={draft} disabled={disabled} onChange={e=>setDraft(e.target.value)}/></label>
 <button disabled={disabled} onClick={()=>void save()}>Save</button><button className="secondary" disabled={disabled} onClick={()=>setEditing(null)}>Cancel</button></div>}
 {rows.map(row=><article className="record" key={String(row.id)}><div><h3>{String(row.title??row.name??row.period??row.entity_type??table)}</h3>
 <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(editablePlanningData(table,row),null,2)}</pre><p className="muted">ID {String(row.id)}{row.version!==undefined?" · Version "+String(row.version):""}</p></div><button disabled={disabled} onClick={()=>{setEditing(String(row.id));setDraft(JSON.stringify(editablePlanningData(table,row),null,2));}}>Edit</button></article>)}
 </section>;
}
