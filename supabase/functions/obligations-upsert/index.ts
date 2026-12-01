import { owner } from "../_shared/documents-auth.ts";
import { DocumentHttpError } from "../_shared/document-endpoint.ts";
import { obligationHandler } from "../_shared/obligation-handler.ts";
import { OBLIGATION_ERRORS } from "../../../packages/core/src/obligations.ts";
Deno.serve(obligationHandler(owner,async({db},input)=>{
 // Atomic RPC checks all current references and invariants under the owner lock.
 const {data,error}=await db.rpc("upsert_obligation",{p_obligation:input});
 if(error){
   if(error.code==="22023"&&error.message==="Obligation revision changed. Reload and retry.")throw new DocumentHttpError(409,error.message);
   if(error.code==="22023"&&(OBLIGATION_ERRORS as readonly string[]).includes(error.message))throw new DocumentHttpError(400,error.message);
   if(["23502","23503","23505","23514","22007","22008","22P02"].includes(error.code))throw new DocumentHttpError(400,"Invalid obligation.");
   throw new Error("Obligation database operation failed.");
 }
 return data;
}));
