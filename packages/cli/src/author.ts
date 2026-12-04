export const DEFAULT_AUTHOR="accountant";
export function validateAuthor(value:unknown):string{
 if(typeof value!=="string"||value.length<1||value.length>80||value!==value.trim()||/[^\x20-\x7e]/u.test(value))throw new Error("Invalid author label.");
 return value;
}
export function extractAuthor(argv:readonly string[]){
 const args:string[]=[];let author:string|undefined;
 for(let i=0;i<argv.length;i++){
   const arg=argv[i]!;
   if(arg!=="--author"){args.push(arg);continue;}
   if(author!==undefined||argv[i+1]?.startsWith("--"))throw new Error("Invalid author label.");
   author=validateAuthor(argv[++i]);
 }
 return {args,author};
}
export function resolveAuthor(flag:string|undefined,env:string|undefined,config:string|undefined){
 return validateAuthor(flag??env??config??DEFAULT_AUTHOR);
}
