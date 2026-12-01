import { documentEndpoint, documentCheck } from "../_shared/documents-auth.ts";
import { documentJson, DocumentHttpError } from "../_shared/document-endpoint.ts";
import { prepareSourceDocuments, DOCUMENT_INVALID, DOCUMENT_BATCH_CONFLICT, type DocumentImportOutcome } from "../../../packages/core/src/source-documents.ts";

// Use RFC 5322 Message-ID consistently (including angle brackets). If unavailable,
// agree on Outlook item IDs before first ingest and never mix namespaces.
documentEndpoint(async({db},body)=>{
  let documents;
  try{documents=await prepareSourceDocuments(body);}
  catch(error){throw new DocumentHttpError(400,error instanceof Error&&error.message===DOCUMENT_BATCH_CONFLICT?DOCUMENT_BATCH_CONFLICT:DOCUMENT_INVALID);}
  // SQL derives ownership from auth.uid(); the invoker's JWT enforces RLS.
  const result=documentCheck(await db.rpc("import_source_documents",{p_documents:documents})) as DocumentImportOutcome;
  return documentJson(result,"error" in result?409:200);
});
