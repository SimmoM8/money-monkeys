import { owner, documentCheck } from "../_shared/documents-auth.ts";
import { documentImportHandler } from "../_shared/document-import-handler.ts";
import type { DocumentImportOutcome } from "../../../packages/core/src/source-documents.ts";

// Use RFC 5322 Message-ID consistently (including angle brackets). If unavailable,
// agree on Outlook item IDs before first ingest and never mix namespaces.
Deno.serve(documentImportHandler(owner,async({db},documents)=>{
  // SQL derives ownership from auth.uid(); the invoker's JWT enforces RLS.
  return documentCheck(await db.rpc("import_source_documents",{p_documents:documents})) as DocumentImportOutcome;
}));
