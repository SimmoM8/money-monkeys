import { describe,expect,it } from "vitest";
import { extractAuthor,resolveAuthor } from "./author";
describe("author identity",()=>{
 it("resolves flag, environment, config and default in that order",()=>{
   expect(resolveAuthor(undefined,undefined,undefined)).toBe("accountant");
   expect(resolveAuthor(undefined,undefined,"Configured accountant")).toBe("Configured accountant");
   expect(resolveAuthor(undefined,"Environment accountant","Configured accountant")).toBe("Environment accountant");
   expect(resolveAuthor("Flag accountant","Environment accountant","Configured accountant")).toBe("Flag accountant");
   expect(extractAuthor(["--author","Agent A","transfers","suggest","--json"])).toEqual({args:["transfers","suggest","--json"],author:"Agent A"});
   for(const args of [["--author"],["--author","--json"],["--author","a","--author","b"],["--author","bad\nlabel"]])expect(()=>extractAuthor(args)).toThrow("Invalid author label.");
 });
});
