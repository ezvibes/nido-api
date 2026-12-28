import test from 'node:test';
import assert from 'node:assert/strict';
import {handleFirenzeHttp} from './http.mjs';
const req = (body, token='fixture-token', other={}) => new Request('https://fixture.invalid/mcp', {method:'POST', headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(token ? {Authorization:`Bearer ${token}`} : {}),...other},body:JSON.stringify(body)});
const list={jsonrpc:'2.0',id:1,method:'tools/list',params:{}};
const gen={jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'firenze_generate_draft',arguments:{windowKey:'2026-12-29',confirmGenerate:true}}};
const ok=(x)=>new Response(JSON.stringify(x),{status:200});

test('HTTP is disabled by default; unauthenticated, browser-origin and oversized bodies never reach Nido',async()=>{
 let calls=0; const fetchImpl=async()=>{calls++; return ok({});};
 assert.equal((await handleFirenzeHttp(req(list),{fetchImpl})).status,404);
 assert.equal((await handleFirenzeHttp(req(list,''),{enabled:true,fetchImpl})).status,401);
 assert.equal((await handleFirenzeHttp(req(list,'fixture-token',{Origin:'https://untrusted.invalid'}),{enabled:true,fetchImpl})).status,403);
 assert.equal((await handleFirenzeHttp(req({...list,large:'x'.repeat(140000)}),{enabled:true,fetchImpl})).status,413);
 assert.equal(calls,0);
});
test('HTTP refuses expired or unauthorized credentials before any tool call',async()=>{
 for(const status of [401,403,500]){
  const calls=[];const fetchImpl=async(u)=>{calls.push(String(u));return new Response('secret error',{status});};
  const r=await handleFirenzeHttp(req(gen),{enabled:true,fetchImpl});
  assert.equal(r.status,status===500?503:status);assert.equal(calls.length,1);assert.match(calls[0],/\/api\/agents\/runs/);assert.doesNotMatch(await r.text(),/secret error/);
 }
});
test('authorized stateless HTTP tools/list and tools/call use same scoped contract',async()=>{
 const calls=[];const fetchImpl=async(u,o)=>{calls.push({url:String(u),body:o.body?JSON.parse(o.body):null,token:o.headers.Authorization});return ok(u.pathname.endsWith('generate-weekly')?{newsletterDraft:'# NYE',concertsCount:12}:{items:[]});};
 const l=await handleFirenzeHttp(req(list),{enabled:true,fetchImpl});
 assert.equal(l.status,200);assert.equal((await l.json()).result.tools.length,6);
 const g=await handleFirenzeHttp(req(gen),{enabled:true,fetchImpl});
 assert.equal(g.status,200);const result=await g.json();assert.equal(JSON.parse(result.result.content[0].text).data.newsletterDraft,'# NYE');
 assert.equal(calls.length,3);assert.equal(calls[2].body.autoPushToBeehiiv,false);assert.equal(calls[2].token,'Bearer fixture-token');
});
