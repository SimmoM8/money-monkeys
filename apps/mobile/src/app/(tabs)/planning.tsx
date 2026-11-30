import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { createDataAccess, PLANNING_TABLES, planningDraft, editablePlanningData, type PlanningTable, type DataRow } from "@money-monkeys/core";
import { useAuth } from "../../features/auth/auth";
import { Button, Card, ErrorText, Field, Page, useUI } from "../../components/ui";
export default function Planning(){
 const {styles}=useUI();
 const {client,session}=useAuth();
 const access=useMemo(()=>createDataAccess(client,session!.user.id),[client,session?.user.id]);
 const [table,setTable]=useState<PlanningTable>("plans"),[rows,setRows]=useState<DataRow[]>([]);
 const [editing,setEditing]=useState<string|null>(null),[draft,setDraft]=useState(""),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const refresh=useCallback(async()=>{setLoading(true);setError("");try{setRows(await access.read(table));}catch{setError("Could not load records.");}finally{setLoading(false);}},[access,table]);
 useEffect(()=>{setRows([]);setEditing(null);void refresh();},[refresh]);
 async function save(){setLoading(true);setError("");try{await access.write(table,JSON.parse(draft),editing==="new"?undefined:editing??undefined);setEditing(null);await refresh();}catch(e){setError(e instanceof Error?e.message:"Could not save record.");}finally{setLoading(false);}}
 return <Page refresh={()=>void refresh()} refreshing={loading}><Text style={styles.title}>Planning</Text><Text style={styles.muted}>Shared records with Grok. Edit JSON fields; Markdown is displayed as plain text.</Text>
 <View style={styles.row}>{PLANNING_TABLES.map(t=><Button key={t} title={t.replace("_"," ")} secondary={table!==t} disabled={loading} onPress={()=>setTable(t)}/>)}</View>
 <ErrorText message={error}/><Button title="Add record" disabled={loading} onPress={()=>{setEditing("new");setDraft(JSON.stringify(planningDraft(table),null,2));}}/>
 {editing&&<Card><Field label="Editable JSON" multiline autoCapitalize="none" value={draft} editable={!loading} onChangeText={setDraft}/><Button title="Save" disabled={loading} onPress={()=>void save()}/><Button title="Cancel" secondary disabled={loading} onPress={()=>setEditing(null)}/></Card>}
 {rows.map(row=><Card key={String(row.id)}><Text style={styles.heading}>{String(row.title??row.name??row.period??row.entity_type??table)}</Text><Text style={styles.text}>{JSON.stringify(editablePlanningData(table,row),null,2)}</Text><Text style={styles.muted}>ID {String(row.id)}{row.version!==undefined?" · Version "+String(row.version):""}</Text><Button title="Edit" secondary disabled={loading} onPress={()=>{setEditing(String(row.id));setDraft(JSON.stringify(editablePlanningData(table,row),null,2));}}/></Card>)}
 <Button title="Refresh" secondary disabled={loading} onPress={()=>void refresh()}/></Page>;
}
