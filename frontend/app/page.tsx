'use client';

import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { LIMITS, type Priority, type Reference, type Message, type RunEvent } from '../../shared/contract';
import { requestRun, RunFailure } from '../lib/run';

const SAMPLE = 'Solana is a fictional coastal region with high youth unemployment, unreliable transport between rural communities and urban markets, and increasing seasonal flooding. Local authorities have limited funding and need three practical priorities for the next two years.';
const FIRST = 'Generate practical recommendations for the approved priorities.';
type Step = { id: string; label: string; summary?: string };
type Turn = { question: string; answer: string; references: Reference[] };
type Phase = 'input' | 'analyzing' | 'review' | 'generating' | 'answer';
type Pending = { kind: 'analyze' } | { kind: 'generate'; question: string; messages: Message[] };
type Active = { id: string; controller: AbortController };

function Markdown({text}: {text:string}) {
  return <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{a:({children})=><span>{children}</span>,img:({alt})=><span>{alt || '[image omitted]'}</span>}}>{text}</ReactMarkdown></div>;
}
function References({items}: {items:Reference[]}) {
  return <div className="references">{items.length ? items.map(ref => <details key={ref.id}><summary><span>{ref.text.split('\n')[0].split(/\.(?=\s)/)[0].slice(0,100)}</span><small>{ref.source}</small></summary><p className="ref-id">{ref.id}</p><p className="evidence-text">{ref.text}</p></details>) : <p className="muted">No matching passages. Recommendations should acknowledge the evidence gap.</p>}</div>;
}
export default function Home() {
  const [briefing, setBriefing] = useState('');
  const [phase, setPhase] = useState<Phase>('input');
  const [priorities, setPriorities] = useState<Priority[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [analysisRefs, setAnalysisRefs] = useState<Reference[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState<Turn|null>(null);
  const [question, setQuestion] = useState('');
  const [problem, setProblem] = useState<{message:string; retryable:boolean}|null>(null);
  const [pending, setPending] = useState<Pending|null>(null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState<number|null>(null);
  const active = useRef<Active|null>(null);
  const priorityHeading = useRef<HTMLHeadingElement>(null);
  const busy = phase === 'analyzing' || phase === 'generating';
  useEffect(() => () => { active.current?.controller.abort(); active.current = null; }, []);
  useEffect(() => { if (phase === 'review' && !problem && !draft) priorityHeading.current?.focus(); }, [phase]);

  function cancelActive() { const run = active.current; active.current = null; run?.controller.abort(); }
  function reset(text: string) {
    cancelActive(); setBriefing(text); setPhase('input'); setPriorities([]); setSteps([]); setAnalysisRefs([]); setTurns([]); setDraft(null); setProblem(null); setPending(null); setNotice(''); setQuestion(''); setCopied(null);
  }
  function stop() {
    cancelActive(); setPhase(phase === 'analyzing' ? 'input' : turns.length ? 'answer' : 'review');
    setProblem(null); setNotice('Stopped. You can retry the request or change your input.');
  }
  async function analyze() {
    if (!briefing.trim()) return;
    cancelActive(); const run = {id:crypto.randomUUID(),controller:new AbortController()}; active.current = run;
    setPhase('analyzing'); setSteps([]); setAnalysisRefs([]); setPriorities([]); setTurns([]); setDraft(null); setQuestion(''); setProblem(null); setNotice(''); setPending({kind:'analyze'});
    let proposed: Priority[] = [];
    try {
      await requestRun('analyze',{runId:run.id,briefing},run.controller.signal,(event:RunEvent) => {
        if (active.current !== run) return;
        if (event.type === 'step.started') { const {stepId,label} = event.payload; setSteps(old=>[...old,{id:stepId,label}]); }
        if (event.type === 'step.completed') { const {stepId,summary} = event.payload; setSteps(old=>old.map(s=>s.id===stepId?{...s,summary}:s)); }
        if (event.type === 'references.selected') setAnalysisRefs(event.payload.references);
        if (event.type === 'priorities.proposed') { proposed = event.payload.priorities; setPriorities(proposed); }
      });
      if (active.current !== run) return;
      if (!proposed.length) throw new RunFailure('No priorities were received. Please retry analysis.');
      setPhase('review'); setPending(null);
    } catch (error) {
      if (active.current !== run) return;
      setPhase('input'); setProblem({message:error instanceof Error?error.message:'Analysis failed.',retryable:!(error instanceof RunFailure)||error.retryable});
    } finally { if(active.current===run) active.current=null; }
  }
  function editPriorities(next: Priority[]) {
    cancelActive(); setPriorities(next); setTurns([]); setDraft(null); setPending(null); setQuestion(''); setProblem(null); setCopied(null); setPhase('review');
    setNotice(turns.length || draft ? 'Priorities changed. Generate a new answer to use the updated scope.' : '');
  }
  async function generate(instruction: string, retryMessages?: Message[], fresh = false) {
    if (!priorities.length || priorities.some(p=>!p.text.trim()) || !instruction.trim()) return;
    cancelActive(); const run = {id:crypto.randomUUID(),controller:new AbortController()}; active.current=run;
    const history: Message[] = (fresh ? [] : turns).slice(-7).flatMap(t=>[{role:'user' as const,content:t.question},{role:'assistant' as const,content:t.answer}]);
    while(history.reduce((n,m)=>n+m.content.length, instruction.length)>LIMITS.history && history.length) history.splice(0,2);
    const messages: Message[] = retryMessages ?? [...history,{role:'user',content:instruction}];
    let current: Turn = {question:instruction,answer:'',references:[]};
    if (fresh) { setTurns([]); setCopied(null); }
    setDraft(current); setPhase('generating'); setProblem(null); setNotice(''); setPending({kind:'generate',question:instruction,messages}); setQuestion('');
    try {
      await requestRun('generate',{runId:run.id,briefing,priorities,messages},run.controller.signal,(event)=>{
        if (active.current !== run) return;
        if (event.type === 'references.selected') current={...current,references:event.payload.references};
        if (event.type === 'response.delta') current={...current,answer:current.answer+event.payload.text};
        if (event.type === 'references.selected'||event.type === 'response.delta') setDraft(current);
      });
      if (active.current !== run) return;
      if (!current.answer.trim()) throw new RunFailure('The model returned an empty answer. Please retry.');
      setTurns(old=>[...old,current]); setDraft(null); setPending(null); setPhase('answer');
    } catch(error) {
      if (active.current !== run) return;
      setPhase(!fresh && turns.length?'answer':'review'); setProblem({message:error instanceof Error?error.message:'Generation failed.',retryable:!(error instanceof RunFailure)||error.retryable});
    } finally { if(active.current===run) active.current=null; }
  }
  function retry() { if(pending?.kind==='analyze') void analyze(); else if(pending?.kind==='generate') void generate(pending.question,pending.messages); }
  async function copy(turn:Turn,index:number) {
    try { await navigator.clipboard.writeText(turn.answer); setCopied(index); } catch { setNotice('Clipboard unavailable. Select the answer text and copy it manually.'); }
  }
  const approved = priorities.length>0 && priorities.every(p=>p.text.trim());
  const reviewing = phase==='review'||phase==='generating'||phase==='answer';
  const stage = phase==='input'||phase==='analyzing'?1:phase==='review'&&!draft?2:3;
  return <>
    <header className="topbar"><div className="brand"><span className="brand-mark" aria-hidden="true">F</span><span>fieldnote<span className="brand-dot">.</span></span></div><span className="workspace">REGIONAL PLANNING / WORKSPACE</span><button className="quiet" onClick={()=>reset('')}>New briefing</button></header>
    <main className="shell">
      <div className="intro"><div className="eyebrow">DECISION SUPPORT / 01</div><h1>From briefing to action.</h1><p>Turn regional challenges into practical priorities, backed by reference evidence.</p></div>
      <nav aria-label="Workflow progress" className="progress">{['Briefing','Review priorities','Recommendations'].map((label,i)=><div key={label} className={`progress-step ${stage===i+1?'current':stage>i+1?'done':''}`} aria-current={stage===i+1?'step':undefined}><span className="step-number">{stage>i+1?'✓':`0${i+1}`}</span><span>{label}</span></div>)}</nav>
      <div className="workspace-grid"><div className="main-column">
        <section className="panel"><div className="panel-heading"><div><div className="eyebrow">01 / INPUT</div><h2>Country briefing</h2></div><button className="secondary small" onClick={()=>reset(SAMPLE)}>Load example</button></div><label className="field-label" htmlFor="briefing">Describe the situation, constraints and timeframe.</label><textarea id="briefing" rows={6} maxLength={LIMITS.briefing} value={briefing} onChange={e=>reset(e.target.value)} placeholder="For example, describe employment, infrastructure and budget constraints…"/><div className="panel-footer"><small className="muted">{briefing.length.toLocaleString()} / {LIMITS.briefing.toLocaleString()} characters</small><button className="primary" disabled={!briefing.trim()||busy} onClick={()=>void analyze()}>{phase==='analyzing'?'Analyzing…':reviewing?'Re-analyze briefing':'Analyze briefing'} <span aria-hidden="true">→</span></button></div></section>
        {steps.length>0&&<section className="panel activity" aria-label="Analysis progress"><h2>Analysis progress</h2><div role="status" aria-live="polite">{steps.map(step=><div key={step.id} className="activity-row"><span className={`status-icon ${step.summary?'complete':''}`} aria-hidden="true">{step.summary?'✓':phase==='analyzing'?'…':'–'}</span><div><strong>{step.label}</strong><p>{step.summary??(phase==='analyzing'?'In progress':'Not completed')}</p></div></div>)}</div></section>}
        {reviewing&&<section className="panel"><div className="panel-heading"><div><div className="eyebrow">02 / REVIEW</div><h2 ref={priorityHeading} tabIndex={-1}>Confirm priorities</h2></div><span className="count">{priorities.length} selected</span></div><p className="muted">Edit, remove or add items. Your approved list guides the model.</p><div className="priority-list">{priorities.map((priority,i)=><div key={priority.id} className="priority-row"><span className="priority-num">{String(i+1).padStart(2,'0')}</span><textarea aria-label={`Priority ${i+1}`} rows={2} maxLength={LIMITS.priority} disabled={busy} value={priority.text} onChange={e=>editPriorities(priorities.map(p=>p.id===priority.id?{...p,text:e.target.value}:p))}/><button className="remove" aria-label={`Remove priority ${i+1}`} disabled={busy} onClick={()=>editPriorities(priorities.filter(p=>p.id!==priority.id))}>×</button></div>)}</div><div className="panel-footer"><button className="secondary" disabled={busy||priorities.length>=LIMITS.priorities} onClick={()=>editPriorities([...priorities,{id:crypto.randomUUID(),text:''}])}>+ Add priority</button><button className="primary" disabled={busy||!approved} onClick={()=>void generate(FIRST, undefined, true)}>Generate recommendations <span aria-hidden="true">→</span></button></div></section>}
        {(busy||problem||notice||pending)&&<div className={`run-status ${problem?'error':''}`} role="status"><div><strong>{problem?'Request not completed':busy?phase==='generating'?'Generating recommendations…':'Analyzing briefing…':notice?'Workspace update':'Ready to retry'}</strong>{problem&&<p>{problem.message}</p>}{notice&&<p>{notice}</p>}{busy&&<p>Keep this tab open or stop the current request.</p>}</div>{busy?<button className="secondary" onClick={stop}>Stop</button>:pending&&<button className="secondary" onClick={retry} disabled={problem?.retryable===false&&pending.kind==='analyze'}>Retry</button>}</div>}
        {(turns.length>0||draft)&&<section className="panel output"><div className="eyebrow">03 / OUTPUT</div><h2>Recommendations</h2>{turns.map((turn,i)=><article key={i} className="answer"><div className="answer-head"><strong>{i===0?'Planning recommendations':turn.question}</strong><button className="secondary small" onClick={()=>void copy(turn,i)}>{copied===i?'Copied!':'Copy answer'}</button></div><Markdown text={turn.answer}/><details className="answer-sources"><summary>Evidence supplied to model ({turn.references.length})</summary><References items={turn.references}/></details></article>)}{draft&&<article className="answer draft"><div className="answer-head"><strong>{draft.question}</strong><span className="count">{busy?'Streaming':'Incomplete'}</span></div>{draft.answer?<Markdown text={draft.answer}/>:<p className="muted">{busy?'Waiting for model output…':'No text received.'}</p>}<details className="answer-sources"><summary>Evidence supplied to model ({draft.references.length})</summary><References items={draft.references}/></details></article>}{turns.length>0&&<form className="follow-up" onSubmit={e=>{e.preventDefault();void generate(question);}}><label htmlFor="followup" className="field-label">Ask a follow-up</label><textarea id="followup" rows={2} maxLength={2000} value={question} disabled={busy} onChange={e=>setQuestion(e.target.value)} placeholder="What could be delivered in the first six months?"/><button className="primary" disabled={busy||!question.trim()} type="submit">Send follow-up →</button></form>}</section>}
      </div><aside className="side-column"><section className="panel evidence"><div className="eyebrow">REFERENCE LIBRARY</div><h2>Source material</h2><p className="muted">Passages selected during analysis. Each generated answer has its own exact reference list.</p>{phase==='input'&&!analysisRefs.length?<div className="empty"><span aria-hidden="true">▤</span><p>Evidence appears after analysis.</p></div>:<References items={analysisRefs}/>}</section><section className="side-note"><h3>About this workspace</h3><p>All reference data is fictional. Recommendations are decision support, not verified real-world policy advice.</p><p>Review evidence before acting. Model output may contain errors.</p></section></aside></div>
      <footer className="footer">FIELDNOTE <span>Evidence-led planning · Fictional reference collection</span></footer>
    </main>
  </>;
}
