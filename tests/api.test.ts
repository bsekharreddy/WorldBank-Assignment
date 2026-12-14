import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { buildIndex } from '../backend/src/index.ts';
import { createApp } from '../backend/src/server.ts';
import { openAICompatible, type ModelProvider } from '../backend/src/llm.ts';
import { readSse } from '../shared/sse.ts';
import type { RunEvent } from '../shared/contract.ts';
const index=await buildIndex();
const briefing='Solana has youth unemployment, transport problems, flooding and limited funding.';
const request={runId:'generation-1',briefing,priorities:[{id:'p1',text:'Improve youth employment'},{id:'p2',text:'Maintain rural roads'},{id:'p3',text:'Improve flood preparedness'}],messages:[{role:'user',content:'Generate recommendations.'}]};
async function listen(server:Server){server.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address==='object');return `http://127.0.0.1:${address.port}`;}
async function close(server:Server){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
async function events(base:string,path:string,body:unknown){const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);assert.ok(response.headers.get('content-type')?.includes('text/event-stream'));const all:RunEvent[]=[];for await(const f of readSse(response.body!))all.push(JSON.parse(f));assert.deepEqual(all.map(e=>e.seq),all.map((_,i)=>i+1));return all;}

test('analysis follows the exact event contract and emits indexed references',async()=>{
 const app=createApp(index);const url=await listen(app);try{
  const result=await events(url,'/api/analyze',{runId:'analysis-1',briefing});
  assert.deepEqual(result.map(e=>e.type),['step.started','step.completed','step.started','references.selected','step.completed','priorities.proposed','run.completed']);
  assert.ok(result.every(e=>e.runId==='analysis-1'));
  const refs=result.find(e=>e.type==='references.selected');assert.ok(refs&&refs.payload.references.length>0);
  const priorities=result.find(e=>e.type==='priorities.proposed');assert.equal(priorities?.payload.priorities.length,3);
 }finally{await close(app);}
});
test('real provider adapter streams from a local HTTP test double; prompt and event evidence match',async()=>{
 let providerBody: any;
 const mock=createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);providerBody=JSON.parse(Buffer.concat(chunks).toString());res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: {"choices":[{"delta":{"content":"## Plan\\n"}}]}\n\n');res.write('data: {"choices":[{"delta":{"content":"Maintain existing routes."},"finish_reason":"stop"}]}\n\n');res.end('data: [DONE]\n\n');});
 const mockUrl=await listen(mock);const app=createApp(index,openAICompatible({LLM_BASE_URL:mockUrl,LLM_MODEL:'fixture'}));const url=await listen(app);try{
  const result=await events(url,'/api/generate',request);
  assert.deepEqual(result.map(e=>e.type),['references.selected','response.delta','response.delta','run.completed']);
  assert.equal(providerBody.stream,true);
  const selected=result[0];assert.equal(selected.type,'references.selected');if(selected.type!=='references.selected')throw Error();
  const context=JSON.parse(providerBody.messages[1].content.split('\n').slice(1).join('\n'));
  assert.deepEqual(context.referenceData,selected.payload.references);assert.deepEqual(context.approvedPriorities,request.priorities);assert.equal(context.briefing,briefing);
  assert.ok(!JSON.stringify(providerBody).includes('international airport'));
 }finally{await close(app);await close(mock);}
});
test('empty provider response and invalid priorities terminate with run.failed',async()=>{
 const provider:ModelProvider={async *stream(){yield ' ';}};const app=createApp(index,provider);const url=await listen(app);try{
  const result=await events(url,'/api/generate',request);assert.equal(result.at(-1)?.type,'run.failed');
  const invalid=await events(url,'/api/generate',{...request,priorities:[]});assert.deepEqual(invalid.map(e=>e.type),['run.failed']);
 }finally{await close(app);}
});
test('provider closing before DONE is a failure even after partial content',async()=>{
 const mock=createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');});const mockUrl=await listen(mock);const app=createApp(index,openAICompatible({LLM_BASE_URL:mockUrl,LLM_MODEL:'fixture'}));const url=await listen(app);try{const result=await events(url,'/api/generate',request);assert.deepEqual(result.map(e=>e.type),['references.selected','response.delta','run.failed']);}finally{await close(app);await close(mock);}
});
test('aborting the client cancels active provider work',async()=>{
 let observe!:()=>void;const cancelled=new Promise<void>(resolve=>{observe=resolve;});
 const provider:ModelProvider={async *stream(_messages,signal){yield 'partial';await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',()=>resolve(),{once:true});});observe();}};
 const app=createApp(index,provider);const url=await listen(app);try{
 const abort=new AbortController();const response=await fetch(url+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:abort.signal});for await(const f of readSse(response.body!)){if(JSON.parse(f).type==='response.delta'){abort.abort();break;}}
 let timeout:ReturnType<typeof setTimeout>|undefined;try{await Promise.race([cancelled,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Provider was not cancelled')),2000);})]);}finally{clearTimeout(timeout);}
 }finally{await close(app);}
});
test('follow-up passes conversation, narrows retrieval and uses a fresh run ID',async()=>{
 let captured: import('../backend/src/llm.ts').ModelMessage[]=[];
 const provider:ModelProvider={async *stream(messages){captured=messages;yield 'Clear drainage channels before the wet season.';}};
 const app=createApp(index,provider);const url=await listen(app);try{
  const history=[{role:'user',content:'Generate recommendations.'},{role:'assistant',content:'Prioritize road maintenance, skills and drainage.'},{role:'user',content:'How should blocked drainage channels and SMS warnings be improved?'}];
  const result=await events(url,'/api/generate',{...request,runId:'followup-2',messages:history});
  assert.ok(result.every(e=>e.runId==='followup-2'));assert.deepEqual(captured.slice(2),history);
  const selected=result[0];assert.equal(selected.type,'references.selected');if(selected.type!=='references.selected')throw Error();
  assert.ok(selected.payload.references.some(r=>r.text.includes('SMS early-warning pilot')));
  assert.ok(!selected.payload.references.some(r=>r.text.includes('Apprenticeship pilot results')));
 }finally{await close(app);}
});
test('missing model configuration fails explicitly rather than returning canned recommendations',async()=>{
 const app=createApp(index,openAICompatible({LLM_BASE_URL:'https://api.openai.com/v1',LLM_MODEL:'gpt-4o-mini'}));const url=await listen(app);try{
  const result=await events(url,'/api/generate',request);assert.equal(result.at(-1)?.type,'run.failed');const failure=result.at(-1);if(failure?.type!=='run.failed')throw Error();assert.equal(failure.payload.code,'MODEL_NOT_CONFIGURED');assert.ok(!result.some(e=>e.type==='response.delta'));
 }finally{await close(app);}
});
