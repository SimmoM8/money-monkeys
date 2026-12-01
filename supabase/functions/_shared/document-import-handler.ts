import { ownerDocumentHandler, documentJson, DocumentHttpError } from "./document-endpoint.ts";
import { prepareSourceDocuments, DOCUMENT_INVALID, DOCUMENT_BATCH_CONFLICT, type PreparedDocument, type DocumentImportOutcome } from "../../../packages/core/src/source-documents.ts";

/** Dependency injection keeps the actual HTTP import path testable without Supabase or mail. */
export function documentImportHandler<T>(authenticate:(token:string)=>Promise<T|null>,save:(owner:T,documents:PreparedDocument[])=>Promise<DocumentImportOutcome>){
  return ownerDocumentHandler(authenticate,async(owner,body)=>{
    let documents;
    try{documents=await prepareSourceDocuments(body);}
    catch(error){throw new DocumentHttpError(400,error instanceof Error&&error.message===DOCUMENT_BATCH_CONFLICT?DOCUMENT_BATCH_CONFLICT:DOCUMENT_INVALID);}
    const result=await save(owner,documents);
    return documentJson(result,"error" in result?409:200);
  });
}
