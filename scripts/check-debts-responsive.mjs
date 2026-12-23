// Run the actual desktop React view with synthetic records; no Supabase, no new dependencies.
import assert from "node:assert/strict";
import { spawn,spawnSync } from "node:child_process";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const url="http://127.0.0.1:4179/tests/debts-smoke.html";
const profile=await mkdtemp(join(tmpdir(),"mm-debts-"));
const chrome=process.env.CHROME_BIN||["google-chrome","chromium","chromium-browser"].find(cmd=>spawnSync(cmd,["--version"],{stdio:"ignore"}).status===0);
assert(chrome,"Chrome or Chromium is required for this check.");
const vite=spawn("pnpm",["--filter","@money-monkeys/desktop","exec","vite","--host","127.0.0.1","--port","4179","--strictPort"],{stdio:"inherit"});
let browser,socket;
async function until(fn,description){for(let i=0;i<120;i++){try{const result=await fn();if(result)return result;}catch{}await delay(250);}throw Error("Timed out: "+description);}
try{
 await until(async()=> (await fetch(url)).ok,"Vite fixture");
 browser=spawn(chrome,["--headless","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const port=await until(async()=>Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]),"Chrome DevTools port");
 const target=await until(async()=> (await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(x=>x.type==="page"),"Chrome page");
 socket=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 let seq=0;const waiting=new Map();
 socket.addEventListener("message",e=>{const msg=JSON.parse(e.data);if(msg.id){const pending=waiting.get(msg.id);if(pending){waiting.delete(msg.id);if(msg.error)pending.reject(Error(msg.error.message));else pending.resolve(msg.result);}}});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;waiting.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const result=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value;};
 await call("Emulation.setDeviceMetricsOverride",{width:360,height:900,deviceScaleFactor:1,mobile:false});
 await call("Page.navigate",{url});
 await until(()=>evaluate("!!document.querySelector('.rd-debts .rd-row')"),"React Debts view");
 const layout=()=>evaluate("({width:innerWidth,scroll:document.documentElement.scrollWidth,rows:[...document.querySelectorAll('.rd-debts .rd-row,.rd-next-up button,.rd-paid-row')].map(e=>e.getBoundingClientRect().height),tiles:[...document.querySelectorAll('.rd-next-up button')].map(e=>e.getBoundingClientRect().top),main:document.querySelector('.rd-debts>section').getBoundingClientRect().bottom,side:document.querySelector('.rd-debts>.rd-side').getBoundingClientRect().top,text:document.querySelector('.rd-debts').innerText})");
 function checkLayout(value){assert.equal(value.width,360);assert(value.scroll<=360,"Horizontal overflow: "+value.scroll);assert(value.rows.every(h=>h>=44),"Tap targets shorter than 44 px");assert(value.tiles.every((top,i)=>i===0||top>value.tiles[i-1]),"Next up is not stacked");assert(value.side>=value.main,"Planner is not below the main section");for(const token of ["needs review","with_collector","in_plan","awaiting_notice","none_due","needs_review","collector_case","instalment_plan","ledger","rationale","recorded obligation","—","mm debts"])assert(!value.text.toLowerCase().includes(token),"Forbidden generated copy: "+token);assert(!/\b\d{4}-\d{2}-\d{2}\b/.test(value.text),"Raw ISO date");}
 const initial=await layout();checkLayout(initial);assert(initial.text.includes("Waiting for the letter"));assert(initial.text.includes("Bills and debts due"));assert(initial.text.includes("waiting for a letter"));
 await evaluate("document.querySelector('.rd-next-up button').click()");
 await until(()=>evaluate("!!document.querySelector('.rd-open .rd-detail')"),"expanded Next up debt");
 checkLayout(await layout());
 await evaluate("document.querySelector('.rd-open .rd-detail button').click()");
 await until(()=>evaluate("!!document.querySelector('dialog[open]')"),"edit sheet");
 const editor=await evaluate("({width:document.querySelector('dialog').clientWidth,scroll:document.querySelector('dialog').scrollWidth,labels:[...document.querySelectorAll('dialog select option')].map(o=>o.textContent)})");
 assert(editor.scroll<=editor.width,"Editor horizontal overflow");assert(editor.labels.includes("Waiting for the letter"));assert(editor.labels.includes("Not set"));
 assert(!editor.labels.some(x=>["needs review","with_collector","in_plan","awaiting_notice","none_due","needs_review","collector_case","instalment_plan"].includes(x.toLowerCase())));
 await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Cancel').click()");
 await until(()=>evaluate("!document.querySelector('dialog')"),"close edit sheet");
 await evaluate("document.querySelector('.rd-paid-row').click()");
 await until(()=>evaluate("document.querySelector('.rd-paid-row').getAttribute('aria-expanded')==='true'"),"paid expansion");
 checkLayout(await layout());
 console.log("Debts: 360px viewport, no horizontal overflow, 44px targets, stacked tiles, inline details, edit sheet and Paid expansion passed.");
}finally{socket?.close();browser?.kill();vite.kill();await delay(500);await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
