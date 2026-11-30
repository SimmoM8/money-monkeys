import { describe,expect,it,vi } from "vitest";
import { addableBanks, bankMark, connectionPresentation, consentTarget, matchingAccounts, normalizeIban, personalAuthMethod, selectSyncConnections, sameAccount } from "./bank-lifecycle";
import { filterSwedishBanks } from "./bank-consent";
import { createBankRepository } from "./bank-repository";
import type { MoneyMonkeysClient } from "./supabase";
const h="00000000-0000-4000-8000-000000000001",k="00000000-0000-4000-8000-000000000002";
const connection=(id:string,name:string)=>({id,aspsp_name:name,aspsp_country:"SE",status:"active",valid_until:"2027-01-30T00:00:00Z",consent_revision:3,disconnected_at:null});
const hb=connection(h,"Handelsbanken"),klarna=connection(k,"Klarna");
describe("independent consent lifecycle",()=>{
 it("adding a new bank does not select or mutate an existing connection",()=>{
   const before=[hb];expect(consentTarget(before,"Klarna")).toEqual({connectionId:null,revision:0});
   expect(before).toEqual([hb]);expect(()=>consentTarget(before,"Handelsbanken")).toThrow("already");
 });
 it("renewal selects exactly one owned bank revision, including disconnected history",()=>{
   expect(consentTarget([hb,klarna],"Handelsbanken",h)).toEqual({connectionId:h,revision:3});
   expect(consentTarget([{...hb,disconnected_at:"2026-11-30"}],"Handelsbanken",h)).toEqual({connectionId:h,revision:3});
   expect(()=>consentTarget([hb,klarna],"Klarna",h)).toThrow("not found");
 });
 it("sync all includes both active banks; scoped sync and disconnect leave other banks alone",()=>{
   expect(selectSyncConnections([hb,klarna]).map(c=>c.id)).toEqual([h,k]);
   expect(selectSyncConnections([hb,klarna],k)).toEqual([klarna]);
   expect(selectSyncConnections([{...hb,disconnected_at:"2026-11-30"},klarna])).toEqual([klarna]);
   expect(()=>selectSyncConnections([hb],k)).toThrow("not found");
 });
 it("only requests hidden personal decoupled BANKID when advertised",()=>{
   expect(personalAuthMethod([{name:"BANKID",psu_type:"personal",approach:"DECOUPLED",hidden_method:true}])).toBe("BANKID");
   for(const method of [{name:"BANKID",psu_type:"business",approach:"DECOUPLED",hidden_method:true},{name:"BANKID",psu_type:"personal",approach:"REDIRECT",hidden_method:true},{name:"BANKID",psu_type:"personal",approach:"DECOUPLED",hidden_method:false}])expect(personalAuthMethod([method])).toBeUndefined();
   expect(personalAuthMethod(undefined)).toBeUndefined();
 });
});
describe("account identity",()=>{
 const old={id:"old",account_hash:"stable-old",currency:"SEK"};
 const current={id:"current",account_hash:"stable-new",identity_hashes:["stable-old","stable-new"],currency:"SEK"};
 it("finds historical account by alternate stable hash across reconsent, idempotently",()=>{
   expect(matchingAccounts([old],current)).toEqual([old]);
   expect(matchingAccounts([old],current)).toEqual([old]);
   expect(sameAccount(old,{...current,identity_hashes:[]})).toBe(false);
 });
 it("matches full validated IBAN fingerprint, never merely a suffix or incompatible currency",()=>{
   expect(sameAccount({...old,iban_hash:"synthetic-fingerprint"},{...current,identity_hashes:[],iban_hash:"synthetic-fingerprint"})).toBe(true);
   expect(sameAccount(old,{...current,currency:"EUR"})).toBe(false);
   expect(normalizeIban("se00 0000 0000 0000 0000 0000")).toBeNull();
   expect(normalizeIban("1234")).toBeNull();
 });
});
describe("bank UI logic",()=>{
 it("shows a renewal warning before expiry and stops disconnected sync actions",()=>{
   expect(connectionPresentation(hb,new Date("2027-01-17T00:00:00Z"))).toMatchObject({label:"Renew soon",renewSoon:true,canSync:true});
   expect(connectionPresentation(hb,new Date("2027-01-30T00:00:00Z"))).toMatchObject({label:"Consent expired",canSync:false});
   expect(connectionPresentation({...hb,disconnected_at:"2026-11-30"},new Date("2026-11-30"))).toMatchObject({label:"Disconnected",renewLabel:"Reconnect",canSync:false});
   expect(connectionPresentation({...hb,status:"error"},new Date("2026-12-01"))).toMatchObject({label:"Sync needs attention",canSync:true});
 });
 it("pins available banks without presenting connected banks as addable",()=>{
   const banks=[{name:"SEB",country:"SE"},{name:"Klarna",country:"SE"},{name:"Handelsbanken",country:"SE"},{name:"klarna",country:"SE"},{name:"Foreign",country:"NO"}];
   expect(filterSwedishBanks(addableBanks(banks,[hb]),[hb],"").map(b=>b.name)).toEqual(["Klarna","SEB"]);
   expect(filterSwedishBanks(addableBanks(banks,[]),[],"").map(b=>b.name)).toEqual(["Handelsbanken","Klarna","SEB"]);
   expect(bankMark("Svenska Handelsbanken").text).toBe("H");
 });
});
describe("repository request isolation",()=>{
 it("sends separate add, renew, sync-all, sync-one and disconnect requests",async()=>{
   const invoke=vi.fn().mockResolvedValue({data:{url:"https://tilisy.enablebanking.com/start",validUntil:"2027-01-30",disconnected:true},error:null});
   const repo=createBankRepository({functions:{invoke}} as unknown as MoneyMonkeysClient,"synthetic-owner");
   await repo.connect("Klarna");await repo.renew(hb);await repo.sync();await repo.sync(k);await repo.disconnect(h);await repo.renew(klarna,true);
   expect(invoke.mock.calls).toEqual([
     ["bank-connect",{body:{name:"Klarna"}}],["bank-connect",{body:{name:"Handelsbanken",connectionId:h}}],
     ["bank-sync",{body:{}}],["bank-sync",{body:{connectionId:k}}],["bank-disconnect",{body:{connectionId:h}}],
     ["bank-connect",{body:{name:"Klarna",connectionId:k,defaultAuth:true}}],
   ]);
 });
});
