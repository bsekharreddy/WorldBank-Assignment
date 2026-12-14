import type { AnalyzeRequest, GenerateRequest, RunEvent } from '../../shared/contract.ts';
import { readSse } from '../../shared/sse.ts';

export class RunFailure extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = true) { super(message); this.retryable = retryable; }
}
export async function consumeRun(stream: ReadableStream<Uint8Array>, runId: string, onEvent: (event: RunEvent) => void) {
  let seq = 0;
  for await (const frame of readSse(stream)) {
    let event: RunEvent;
    try { event = JSON.parse(frame); } catch { throw new RunFailure('The server sent an invalid stream event.'); }
    if (event.runId !== runId) continue;
    if (!Number.isSafeInteger(event.seq) || event.seq !== seq + 1) throw new RunFailure('The response arrived out of order. Please retry.');
    seq = event.seq;
    if (event.type === 'run.failed') throw new RunFailure(event.payload.message, event.payload.retryable);
    onEvent(event);
    if (event.type === 'run.completed') return;
  }
  throw new RunFailure('The connection closed before the response finished. Please retry.');
}
export async function requestRun(endpoint: 'analyze' | 'generate', body: AnalyzeRequest | GenerateRequest, signal: AbortSignal, onEvent: (event: RunEvent) => void) {
  const response = await fetch(`/api/${endpoint}`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal});
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new RunFailure(`The backend could not start this request (HTTP ${response.status}).`);
  await consumeRun(response.body, body.runId, onEvent);
}
