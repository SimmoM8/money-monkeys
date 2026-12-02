import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { ownerDocumentHandler } from "./document-endpoint.ts";

export type DocumentOwner={userId:string;db:ReturnType<typeof createClient>};
/** Use the platform's public anon key and the actual owner access token for every query/RPC. */
export async function owner(token:string,author?:string):Promise<DocumentOwner|null>{
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_ANON_KEY");
  if(!url||!key)throw new Error("Missing document endpoint configuration.");
  const db=createClient(url,key,{global:{headers:{Authorization:"Bearer "+token,...(author?{"x-money-monkeys-author":author}:{})}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {data,error}=await db.auth.getUser(token);
  if(error||!data.user)return null;
  return {userId:data.user.id,db};
}
export function documentEndpoint(action:(owner:DocumentOwner,body:unknown)=>Promise<Response>){
  Deno.serve(ownerDocumentHandler(owner,action));
}
export function documentCheck<T>(response:{data:T;error:unknown}):T{
  if(response.error)throw new Error("Document database operation failed.");
  return response.data;
}
export async function documentPages<T>(load:(offset:number)=>PromiseLike<{data:T[]|null;error:unknown}>):Promise<T[]>{
  const result:T[]=[];
  for(let offset=0;;offset+=200){
    const rows=documentCheck(await load(offset))??[];
    result.push(...rows);if(rows.length<200)return result;
  }
}
