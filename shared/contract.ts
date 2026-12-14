export type Priority = { id: string; text: string };
export type Reference = { id: string; source: string; text: string };
export type Message = { role: 'user' | 'assistant'; content: string };
export type AnalyzeRequest = { runId: string; briefing: string };
export type GenerateRequest = AnalyzeRequest & { priorities: Priority[]; messages: Message[] };
export type Payloads = {
  'step.started': { stepId: string; label: string };
  'step.completed': { stepId: string; summary: string };
  'references.selected': { references: Reference[] };
  'priorities.proposed': { priorities: Priority[] };
  'response.delta': { text: string };
  'run.completed': Record<string, never>;
  'run.failed': { code: string; message: string; retryable: boolean };
};
export type EventType = keyof Payloads;
export type RunEvent = { [K in EventType]: { runId: string; seq: number; type: K; payload: Payloads[K] } }[EventType];
export const LIMITS = { briefing: 12000, priority: 500, priorities: 10, messages: 16, message: 16000, history: 48000 };
