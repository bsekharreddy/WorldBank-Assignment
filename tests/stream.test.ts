import test from 'node:test';
import assert from 'node:assert/strict';
import { readSse } from '../shared/sse.ts';
import { consumeRun } from '../frontend/lib/run.ts';
import type { RunEvent } from '../shared/contract.ts';
const encoder=new TextEncoder();
function splitStream(text:string){const bytes=encoder.encode(text);return new ReadableStream<Uint8Array>({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});}
const frame=(seq:number,type:string,payload:object,runId='r1')=>`data: ${JSON.stringify({runId,seq,type,payload})}\r\n\r\n`;
test('SSE parser handles byte fragmentation, CRLF, comments, UTF-8 and multiline data',async()=>{
  const result=[];for await(const f of readSse(splitStream(': ping\r\ndata: café — 🌱\r\ndata: second\r\n\r\n')))result.push(f);
  assert.deepEqual(result,['café — 🌱\nsecond']);
});
test('client ignores stale run, stops after terminal, and preserves event order',async()=>{
  const result:RunEvent[]=[];
  await consumeRun(splitStream(frame(1,'response.delta',{text:'old'},'old')+frame(1,'response.delta',{text:'new'})+frame(2,'run.completed',{})+frame(3,'response.delta',{text:'late'})),'r1',e=>result.push(e));
  assert.deepEqual(result.map(e=>e.type),['response.delta','run.completed']);
});
test('client distinguishes interruption, server failure, and sequence gaps',async()=>{
  await assert.rejects(consumeRun(splitStream(frame(1,'response.delta',{text:'partial'})),'r1',()=>{}),/closed before/);
  await assert.rejects(consumeRun(splitStream(frame(1,'run.failed',{message:'rate limited',retryable:true,code:'MODEL_RATE_LIMIT'})),'r1',()=>{}),/rate limited/);
  await assert.rejects(consumeRun(splitStream(frame(2,'run.completed',{})),'r1',()=>{}),/out of order/);
});
