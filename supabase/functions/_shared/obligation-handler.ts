import { ownerDocumentHandler, documentJson, DocumentHttpError } from "./document-endpoint.ts";
import { validateObligationUpsert, OBLIGATION_ERRORS, type ObligationInput } from "../../../packages/core/src/obligations.ts";
export function obligationHandler<T>(authenticate:(token:string)=>Promise<T|null>,save:(owner:T,input:ObligationInput)=>Promise<unknown>){
 return ownerDocumentHandler(authenticate,async(owner,body)=>{
   let input:ObligationInput;
   try{input=validateObligationUpsert(body);}
   catch(error){const message=error instanceof Error&& (OBLIGATION_ERRORS as readonly string[]).includes(error.message)?error.message:"Invalid obligation.";throw new DocumentHttpError(400,message);}
   return documentJson(await save(owner,input));
 });
}
