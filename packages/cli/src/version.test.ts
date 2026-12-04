import { describe,expect,it,vi } from "vitest";
import { createRequire } from "node:module";
import { main } from "./main";
describe("version",()=>{
 it("prints the manifest version in JSON without authentication",async()=>{
   const write=vi.spyOn(process.stdout,"write").mockImplementation(()=>true);
   try{
     await main(["version","--json"]);
     const require=createRequire(import.meta.url);
     const version=(require("../package.json") as {version:string}).version;
     expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toEqual({ok:true,command:"version",data:{version}});
     expect((require("../../../apps/mobile/app.json") as {expo:{version:string}}).expo.version).toBe(version);
   }finally{write.mockRestore();}
 });
});
