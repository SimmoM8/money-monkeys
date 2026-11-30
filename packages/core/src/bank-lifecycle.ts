/** Portable bank lifecycle/UI rules; the database enforces the same owner/ASPSP boundaries. */
export type BankIdentity = { id:string; aspsp_name:string; aspsp_country:string; status:string; valid_until:string; disconnected_at?:string|null; consent_revision?:number };
export type AuthMethod = {name:string;psu_type?:string;approach?:string;hidden_method?:boolean};
export const PREFERRED_AUTH_METHOD = "BANKID";
export function personalAuthMethod(methods:readonly AuthMethod[]|undefined):string|undefined {
 return methods?.find(m=>m.name.toUpperCase()===PREFERRED_AUTH_METHOD&&m.psu_type==="personal"&&m.approach==="DECOUPLED"&&m.hidden_method===true)?.name;
}
export function normalizeIban(iban:unknown):string|null {
 if(typeof iban!=="string")return null;
 const value=iban.replace(/\s/gu,"").toUpperCase();
 if(!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/u.test(value))return null;
 // ISO 13616 checksum. Never match on last four digits.
 let remainder=0;
 for(const c of value.slice(4)+value.slice(0,4)){
   const digits=/[A-Z]/u.test(c)?String(c.charCodeAt(0)-55):c;
   for(const digit of digits)remainder=(remainder*10+Number(digit))%97;
 }
 return remainder===1?value:null;
}
export function consentTarget(connections:readonly BankIdentity[],name:string,renewId?:string) {
 const existing=connections.find(c=>c.aspsp_country==="SE"&&c.aspsp_name===name);
 if(renewId!==undefined){
   if(!existing||existing.id!==renewId)throw new Error("Connection not found.");
   return {connectionId:existing.id,revision:existing.consent_revision??0};
 }
 if(existing)throw new Error("This bank already has a connection. Use Renew or Reconnect.");
 return {connectionId:null,revision:0};
}
export function connectionPresentation(connection:BankIdentity,now:Date) {
 const days=Math.ceil((Date.parse(connection.valid_until)-now.getTime())/86400000);
 if(connection.disconnected_at)return {label:"Disconnected",tone:"neutral" as const,renewLabel:"Reconnect",canSync:false,canDisconnect:false,renewSoon:false,days:null};
 if(connection.status==="expired"||!Number.isFinite(days)||Date.parse(connection.valid_until)<=now.getTime())return {label:"Consent expired",tone:"warning" as const,renewLabel:"Renew",canSync:false,canDisconnect:true,renewSoon:true,days:0};
 if(connection.status==="setup_failed")return {label:"Setup incomplete",tone:"warning" as const,renewLabel:"Reconnect",canSync:false,canDisconnect:true,renewSoon:true,days};
 const renewSoon=days<=14;
 return {label:connection.status==="active"?(renewSoon?"Renew soon":"Connected"):"Sync needs attention",tone:connection.status==="active"&&!renewSoon?"success" as const:"warning" as const,renewLabel:"Renew",canSync:true,canDisconnect:true,renewSoon,days};
}
export function bankMark(name:string) {
 const normalized=name.toLowerCase();
 return normalized.includes("handelsbanken")?{text:"H",brand:"handelsbanken"}:normalized.includes("klarna")?{text:"K",brand:"klarna"}:{text:name.trim().slice(0,2).toUpperCase()||"B",brand:"generic"};
}
export function addableBanks<T extends {name:string;country:string}>(banks:readonly T[],connections:readonly BankIdentity[]) {
 const existing=new Set(connections.map(c=>c.aspsp_country+":"+c.aspsp_name.trim().toLowerCase()));
 return banks.filter(b=>b.country==="SE"&&!existing.has(b.country+":"+b.name.trim().toLowerCase()));
}
export type IdentityEvidence={id:string;account_hash:string;identity_hashes?:string[]|null;iban_hash?:string|null;currency:string;merged_into_account_id?:string|null};
export function sameAccount(a:IdentityEvidence,b:IdentityEvidence) {
 if(a.currency!==b.currency)return false;
 const hashes=new Set([a.account_hash,...(a.identity_hashes??[])].filter(Boolean));
 return [b.account_hash,...(b.identity_hashes??[])].some(h=>hashes.has(h))||!!a.iban_hash&&a.iban_hash===b.iban_hash;
}
export function matchingAccounts(accounts:readonly IdentityEvidence[],incoming:IdentityEvidence) {
 return accounts.filter(a=>sameAccount(a,incoming));
}

export function selectSyncConnections<T extends Pick<BankIdentity,"id"|"disconnected_at">>(connections:readonly T[],connectionId?:string):T[] {
 if(connectionId!==undefined&&!connections.some(c=>c.id===connectionId))throw new Error("Connection not found.");
 return connections.filter(c=>!c.disconnected_at&&(connectionId===undefined||c.id===connectionId));
}
