import { describe,expect,it } from "vitest";
import { prepareSourceDocuments, canonicalDocumentBytes, documentContentHash, buildDocumentCompleteness, klarnaSeInvoicePeriodContaining, klarnaSeInvoicePeriodsBetween, stockholmDocumentDate, type SourceDocument, type CompletenessPayment } from "./source-documents";

const input={message_id:"<synthetic-1@example.invalid>",sender:"synthetic@example.invalid",received_at:"2026-10-15T08:22:00+02:00",subject:"Synthetic invoice",body_html:"<p>Synthetic  evidence</p>\n",body_text:"alternative text"};
describe("immutable source evidence",()=>{
 it("hashes the exact canonical UTF-8 bytes with UTC seconds and HTML precedence",async()=>{
   const [row]=await prepareSourceDocuments(input);
   expect(new TextDecoder().decode(canonicalDocumentBytes(row!))).toBe("synthetic@example.invalid\n2026-10-15T06:22:00Z\nSynthetic invoice\n<p>Synthetic  evidence</p>\n\n");
   const hash=await documentContentHash(row!);
   expect(hash).toMatch(/^[a-f0-9]{64}$/);
   expect((await prepareSourceDocuments({...input,message_id:"different",received_at:"2026-10-15T06:22:00.0000000Z"}))[0]!.content_hash).toBe(hash);
   expect((await prepareSourceDocuments({...input,body_html:"<p>Changed</p>"}))[0]!.content_hash).not.toBe(hash);
 });
 it("preserves raw whitespace, falls back to text and ignores injected ownership/hash",async()=>{
   const [row]=await prepareSourceDocuments({...input,body_html:"",body_text:"  å\n",user_id:"another-owner",content_hash:"forged",ingested_by:"user"});
   expect(row).toMatchObject({body_html:"",body_text:"  å\n",ingested_by:"grok"});
   expect(row).not.toHaveProperty("user_id");
   expect(row!.content_hash).not.toBe("forged");
   expect(new TextDecoder().decode(canonicalDocumentBytes(row!))).toContain("  å\n\n");
 });
 it("rejects malformed or missing fields and inconsistent same-ID batch entries",async()=>{
   for(const candidate of [[],{}, {...input,received_at:"2026-02-30T00:00:00Z"}, {...input,received_at:"2026-10-15T08:22:00"}, {...input,body_html:"",body_text:null}, {...input,message_id:""}, {...input,sender:""}]){
     await expect(prepareSourceDocuments(candidate)).rejects.toThrow("Invalid source document.");
   }
   await expect(prepareSourceDocuments([input,{...input,body_html:"changed"}])).rejects.toThrow("Conflicting message IDs");
   expect(await prepareSourceDocuments([input,input])).toHaveLength(2);
 });
});
describe("PR A completeness",()=>{
 it("uses the 15th–14th cycle and includes November but not the still-open December period",()=>{
   expect(klarnaSeInvoicePeriodContaining("2026-11-14")).toEqual({period_start:"2026-10-15",period_end:"2026-11-14"});
   expect(klarnaSeInvoicePeriodContaining("2026-11-15")).toEqual({period_start:"2026-11-15",period_end:"2026-12-14"});
   expect(klarnaSeInvoicePeriodContaining("2027-01-01")).toEqual({period_start:"2026-12-15",period_end:"2027-01-14"});
   expect(klarnaSeInvoicePeriodsBetween("2026-11","2026-12","2026-12-01")).toEqual([{period_start:"2026-10-15",period_end:"2026-11-14",status:"missing"}]);
   expect(klarnaSeInvoicePeriodsBetween("2026-11","2026-11","2026-11-14")).toEqual([]);
   expect(klarnaSeInvoicePeriodsBetween("2026-11","2026-11","2026-11-15")).toHaveLength(1);
 });
 it("lists full ingested IDs without bodies; separates primary and wider HB expenses",async()=>{
   const [prepared]=await prepareSourceDocuments(input);
   const doc:SourceDocument={...prepared!,id:"doc",user_id:"owner",provider:"outlook_email",created_at:"2026-10-15T06:22:00Z",updated_at:"2026-10-15T06:22:00Z",ingested_at:"2026-10-15T06:22:00Z"};
   const tx=(id:string,description:string,extra:Partial<CompletenessPayment>={}):CompletenessPayment=>({id,description,bank_account_id:"hb",transaction_date:"2026-11-21",direction:"expense",amount_ore:12345,...extra});
   const rows=[tx("primary","Klarna*SyntheticMerchant"),tx("wide","K*SyntheticShop"),tx("both","K*Klarna"),tx("credit","Klarna",{direction:"income"}),tx("other-bank","Klarna",{bank_account_id:"other"}),tx("settled","Klarna",{accounting_role:"settlement"}),tx("ordinary","Synthetic shop")];
   const plan=buildDocumentCompleteness([doc],rows,[{id:"hb",connection_id:"h"},{id:"other",connection_id:"k"}],[{id:"h",aspsp_name:"Svenska Handelsbanken",aspsp_country:"SE"},{id:"k",aspsp_name:"Klarna",aspsp_country:"SE"}],"2026-12-01",{from:"2026-11"});
   expect(plan.report.ingested_message_ids).toEqual([input.message_id]);
   expect(plan.report.ingested_documents[0]).toMatchObject({content_hash:doc.content_hash,sender:input.sender,subject:input.subject});
   expect(JSON.stringify(plan)).not.toContain("body_html");
   expect(JSON.stringify(plan)).not.toContain("alternative text");
   expect(plan.report.expected_invoice_periods).toEqual([{period_start:"2026-10-15",period_end:"2026-11-14",status:"missing"}]);
   expect(plan.report.unexplained_bank_payments.map(p=>p.id)).toEqual(["primary","both"]);
   expect(plan.report.possible_klarna_settlements.map(p=>p.id)).toEqual(["wide"]);
   expect(plan.reviews).toContainEqual(expect.objectContaining({type:"missing_klarna_invoice",blocking:true}));
   expect(plan.reviews).toContainEqual(expect.objectContaining({type:"klarna_possible_settlement",blocking:false,transaction_ids:["wide"]}));
 });
 it("uses Swedish date boundaries and defaults to the earlier evidence month",()=>{
   expect(stockholmDocumentDate(new Date("2026-11-30T23:15:00Z"))).toBe("2026-12-01");
   const result=buildDocumentCompleteness([],[{id:"old",bank_account_id:"hb",direction:"expense",amount_ore:100,transaction_date:"2026-06-02",description:"Klarna"}],[{id:"hb",connection_id:"h"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}],"2026-12-01");
   expect(result.report.from).toBe("2026-06");
   expect(buildDocumentCompleteness([],[],[],[],"2026-12-01").report.from).toBe("2026-08");
 });
});

describe("PR B completeness",()=>{
 it("tracks present October, missing November, ignored mail, open obligations and unmatched bank payments",async()=>{
   const [prepared]=await prepareSourceDocuments(input);
   const doc:SourceDocument={...prepared!,id:"invoice-doc",user_id:"owner",provider:"outlook_email",created_at:"2026-10-15T06:22:00Z",updated_at:"2026-10-15T06:22:00Z",ingested_at:"2026-10-15T06:22:00Z"};
   const docs=[doc,{...doc,id:"ignored-doc",provider_message_id:"synthetic-ignored"},{...doc,id:"new-doc",provider_message_id:"synthetic-new"}];
   const tx=(id:string,description:string):CompletenessPayment=>({id,description,bank_account_id:"hb",transaction_date:"2026-11-20",direction:"expense",amount_ore:50000});
   const plan=buildDocumentCompleteness(docs,[tx("matched","K*Klarna"),tx("primary","Klarna*SyntheticShop"),tx("possible","K*SyntheticShop")],[{id:"hb",connection_id:"h"}],[{id:"h",aspsp_name:"Handelsbanken",aspsp_country:"SE"}],"2026-12-01",{from:"2026-10"},{
     obligations:[{id:"invoice",kind:"klarna_monthly_invoice",status:"partial",period_start:"2026-09-15",period_end:"2026-10-14",total_ore:123400},{id:"ignored",kind:"ignore",status:"ignored",period_start:null,period_end:null,total_ore:0}],
     sources:[{obligation_id:"invoice",source_document_id:"invoice-doc"},{obligation_id:"ignored",source_document_id:"ignored-doc"}],
     settlements:[{obligation_id:"invoice",transaction_id:"matched",amount_ore:50000}],
   });
   expect(plan.report.expected_invoice_periods).toEqual([{period_start:"2026-09-15",period_end:"2026-10-14",status:"present",obligation_id:"invoice"},{period_start:"2026-10-15",period_end:"2026-11-14",status:"missing"}]);
   expect(plan.report.counts).toMatchObject({ingested:3,interpreted:1,ignored:1,uninterpreted:1,missing_periods:1});
   expect(plan.report.open_obligations[0]).toMatchObject({remaining_ore:73400});
   expect(plan.report.uninterpreted_documents.map(d=>d.id)).toEqual(["new-doc"]);
   expect(plan.report.unexplained_bank_payments.map(p=>p.id)).toEqual(["primary"]);
   expect(plan.report.possible_klarna_settlements.map(p=>p.id)).toEqual(["possible"]);
   expect(plan.reviews.filter(r=>r.type==="missing_klarna_invoice")).toHaveLength(1);
 });
});

describe("undated spend completeness",()=>{
 it("flags active obligation lines with no reliable purchase date without inventing a period",()=>{
   const plan=buildDocumentCompleteness([],[],[],[],"2026-12-01",{},{
     obligations:[],sources:[],settlements:[],undated_lines:[{id:"undated",obligation_id:"plan",amount_ore:1234}]
   });
   expect(plan.report.undated_obligation_line_count).toBe(1);
   expect(plan.report.undated_obligation_lines).toEqual([{id:"undated",obligation_id:"plan",amount_ore:1234}]);
 });
});

describe("confirmed no-invoice periods",()=>{
 it("treats an accountant no-invoice resolution as closed evidence",()=>{
   const plan=buildDocumentCompleteness([],[],[],[],"2026-12-01",{from:"2026-11"},{
     obligations:[],sources:[],settlements:[],
     resolutions:[{period_start:"2026-10-15",period_end:"2026-11-14",resolution:"no_invoice"}]
   });
   expect(plan.report.expected_invoice_periods).toEqual([{period_start:"2026-10-15",period_end:"2026-11-14",status:"confirmed_no_invoice"}]);
   expect(plan.report.counts.missing_periods).toBe(0);
   expect(plan.reviews.filter(r=>r.type==="missing_klarna_invoice")).toHaveLength(0);
 });
});
