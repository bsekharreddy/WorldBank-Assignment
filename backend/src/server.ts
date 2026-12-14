import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { LIMITS, type AnalyzeRequest, type GenerateRequest, type EventType, type Payloads, type RunEvent } from '../../shared/contract.ts';
import { loadIndex, retrieve, type Index } from './index.ts';
import { propose } from './analysis.ts';
import { openAICompatible, promptFor, ProviderError, type ModelProvider } from './llm.ts';

class InputError extends Error {}
function bounded(value: unknown, max: number): value is string { return typeof value === 'string' && !!value.trim() && value.length <= max; }
function validate(body: unknown, generate: boolean): AnalyzeRequest | GenerateRequest {
  if (!body || typeof body !== 'object') throw new InputError('A JSON request is required.');
  const b = body as Record<string, unknown>;
  if (!bounded(b.runId, 128) || !bounded(b.briefing, LIMITS.briefing)) throw new InputError('Provide a run ID and a briefing of 1–12,000 characters.');
  if (!generate) return { runId: b.runId, briefing: b.briefing };
  if (!Array.isArray(b.priorities) || b.priorities.length < 1 || b.priorities.length > LIMITS.priorities || !b.priorities.every(p => p && bounded(p.id, 128) && bounded(p.text, LIMITS.priority)) || new Set(b.priorities.map(p => p.id)).size !== b.priorities.length) throw new InputError('Provide 1–10 distinct, nonempty approved priorities.');
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > LIMITS.messages || !b.messages.every(m => m && ['user','assistant'].includes(m.role) && bounded(m.content, LIMITS.message)) || b.messages.at(-1).role !== 'user' || b.messages.reduce((sum,m) => sum + m.content.length, 0) > LIMITS.history) throw new InputError('Provide valid conversation messages ending in a user instruction.');
  return { runId: b.runId, briefing: b.briefing, priorities: b.priorities.map(p => ({ id:p.id, text:p.text })), messages: b.messages.map(m => ({role:m.role, content:m.content})) };
}
async function readJson(req: IncomingMessage): Promise<unknown> {
  const pieces: Buffer[] = []; let bytes = 0;
  for await (const piece of req) {
    bytes += piece.length;
    if (bytes > 512 * 1024) throw new InputError('Request is too large.');
    pieces.push(piece);
  }
  try { return JSON.parse(Buffer.concat(pieces).toString('utf8')); } catch { throw new InputError('Invalid JSON.'); }
}
function json(res: ServerResponse, code: number, message: string) {
  res.writeHead(code, {'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify({message}));
}
export function createApp(index: Index, provider: ModelProvider = openAICompatible()) {
  return createServer(async (req, res) => {
    const path = req.url?.split('?')[0];
    if (req.method === 'GET' && path === '/health') { json(res, 200, 'OK'); return; }
    if (req.method !== 'POST' || !['/api/analyze','/api/generate'].includes(path || '')) { json(res, 404, 'Not found'); return; }
    if (!req.headers['content-type']?.startsWith('application/json')) { json(res, 415, 'Use application/json.'); return; }
    let body: unknown;
    try { body = await readJson(req); } catch (error) { if (!res.destroyed) json(res, 400, error instanceof InputError ? error.message : 'Invalid request'); return; }
    const runId = (body as {runId?: unknown} | null)?.runId;
    if (!bounded(runId, 128)) { json(res, 400, 'A valid runId is required.'); return; }
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    res.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});
    res.flushHeaders();
    let seq = 0, terminal = false;
    async function emit<K extends EventType>(type: K, payload: Payloads[K]) {
      if (terminal || abort.signal.aborted) return;
      const event = {runId, seq:++seq, type, payload} as RunEvent;
      terminal = type === 'run.completed' || type === 'run.failed';
      if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) await once(res, 'drain', {signal:abort.signal});
    }
    const heartbeat = setInterval(() => { if (!res.writableEnded && !res.writableNeedDrain && !terminal) res.write(': keep-alive\n\n'); }, 15000);
    try {
      const request = validate(body, path === '/api/generate');
      if (path === '/api/analyze') {
        await emit('step.started', {stepId:'analyze',label:'Reading the briefing'});
        const priorities = propose(request.briefing);
        await emit('step.completed', {stepId:'analyze',summary:'Key issues identified.'});
        await emit('step.started', {stepId:'references',label:'Searching the reference index'});
        const references = retrieve(index, request.briefing);
        await emit('references.selected', {references});
        await emit('step.completed', {stepId:'references',summary:`${references.length} relevant passages selected.`});
        await emit('priorities.proposed', {priorities});
      } else {
        const generate = request as GenerateRequest;
        const latest = generate.messages.at(-1)!.content;
        const query = generate.messages.length > 1
          ? latest
          : generate.priorities.map(p=>p.text).join(' ') + ' ' + latest;
        const references = retrieve(index, generate.briefing, query);
        await emit('references.selected', {references});
        let output = '';
        for await (const text of provider.stream(promptFor(generate,references),abort.signal)) {
          if (abort.signal.aborted) break;
          output += text;
          if (output.length > LIMITS.message) throw new ProviderError('The response exceeded the supported length. Try a narrower question.', 'MODEL_TRUNCATED');
          await emit('response.delta', {text});
        }
        if (!output.trim()) throw new ProviderError('The model returned an empty answer.', 'MODEL_EMPTY');
      }
      await emit('run.completed', {});
    } catch (error) {
      if (!abort.signal.aborted) {
        const failure = error instanceof InputError ? {code:'INVALID_INPUT',message:error.message,retryable:false} : error instanceof ProviderError ? {code:error.code,message:error.message,retryable:error.retryable} : {code:'REQUEST_FAILED',message:'The request could not finish. Check the backend connection or model configuration and retry.',retryable:true};
        await emit('run.failed', failure).catch(() => {});
      }
    } finally { clearInterval(heartbeat); if (!res.destroyed) res.end(); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = await loadIndex();
  const port = Number(process.env.PORT || 4000);
  createApp(index).listen(port, '127.0.0.1', () => console.log(`Backend listening on http://127.0.0.1:${port}`));
}
