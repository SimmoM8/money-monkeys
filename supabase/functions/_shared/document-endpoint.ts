/** Owner-only endpoint contract. No privileged client and no cron authentication. */
export const documentHeaders={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, apikey, content-type, x-client-info, x-money-monkeys-author","access-control-allow-methods":"POST, OPTIONS","cache-control":"no-store"};
export const DOCUMENT_AUTH_ERROR="Authentication required.";
export const DOCUMENT_REQUEST_ERROR="Invalid source document.";
export const DOCUMENT_SERVER_ERROR="Document operation failed. Check permissions and migration.";
export const MAX_DOCUMENT_REQUEST_BYTES=8*1024*1024;
export const documentJson=(value:unknown,status=200)=>Response.json(value,{status,headers:documentHeaders});
export class DocumentHttpError extends Error {
  constructor(public readonly status:400|401|409, message:string){super(message);}
}
export function ownerDocumentHandler<T>(authenticate:(token:string,author?:string)=>Promise<T|null>,action:(owner:T,body:unknown)=>Promise<Response>){
  return async(req:Request):Promise<Response>=>{
    if(req.method==="OPTIONS")return new Response(null,{headers:documentHeaders});
    if(req.method!=="POST")return documentJson({error:"Method not allowed."},405);
    const token=req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if(!token)return documentJson({error:DOCUMENT_AUTH_ERROR},401);
    try{
      const author=req.headers.get("x-money-monkeys-author")??undefined;
      if(author!==undefined&&(author.length<1||author.length>80||author!==author.trim()||/[^\x20-\x7e]/u.test(author)))return documentJson({error:"Invalid author label."},400);
      const owner=await authenticate(token,author);
      if(!owner)return documentJson({error:DOCUMENT_AUTH_ERROR},401);
      if(Number(req.headers.get("content-length"))>MAX_DOCUMENT_REQUEST_BYTES)return documentJson({error:DOCUMENT_REQUEST_ERROR},400);
      // Bound the bytes before JSON decoding, even when Content-Length is missing.
      const reader=req.body?.getReader();
      if(!reader)return documentJson({error:DOCUMENT_REQUEST_ERROR},400);
      const decoder=new TextDecoder("utf-8",{fatal:true});let body="",size=0;
      try{
        for(;;){
          const chunk=await reader.read();if(chunk.done)break;
          size+=chunk.value.byteLength;
          if(size>MAX_DOCUMENT_REQUEST_BYTES){await reader.cancel();return documentJson({error:DOCUMENT_REQUEST_ERROR},400);}
          body+=decoder.decode(chunk.value,{stream:true});
        }
        body+=decoder.decode();
      }catch{return documentJson({error:DOCUMENT_REQUEST_ERROR},400);}
      let value:unknown;
      try{value=JSON.parse(body);}catch{return documentJson({error:DOCUMENT_REQUEST_ERROR},400);}
      return await action(owner,value);
    }catch(error){
      if(error instanceof DocumentHttpError)return documentJson({error:error.message},error.status);
      // Do not log request content or expose SDK / SQL errors.
      return documentJson({error:DOCUMENT_SERVER_ERROR},502);
    }
  };
}
