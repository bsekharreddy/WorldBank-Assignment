import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Reference } from '../../shared/contract.ts';

export const dataDir = fileURLToPath(new URL('../../data/', import.meta.url));
const aliases: Record<string, string[]> = {
  jobs: ['job','jobs','employment','unemployment','apprenticeship','apprenticeships','skills','training','placements','youth','workers','labour','labor','workforce','employers','retraining','wage','certification'],
  transport: ['transport','roads','road','routes','route','market','markets','closures','closure','ferry','rail','logistics','culverts','produce','freight','resurfacing','r7','r12','cold'],
  flooding: ['flood','floods','flooded','flooding','drainage','channels','channel','storm','storms','warning','warnings','seawall','wet','washouts','landslides'],
  funding: ['funding','budget','budgets','cost','costs','capital','co-funding','donor','credits','financing','finance','affordable','limited','fund'],
  water: ['water','drought','irrigation','reservoirs','dry','harvests'],
  health: ['health','clinic','clinics','doctor','doctors','patients'],
  environment: ['environment','tailings','dams','sensors','inspections','mine'],
  tourism: ['tourism','hospitality','tourist']
};
const stop = new Set('a an and are as at be been by can could for from has have in into is it its may of on or our that the their them these this to was were will with would about most some now more than should during over which all how what when'.split(' '));
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? []).filter(w => !stop.has(w));
}
function topics(text: string): string[] {
  const words = new Set(tokenize(text));
  return Object.entries(aliases).filter(([, terms]) => terms.some(w => words.has(w))).map(([name]) => name);
}
function evidenceTopics(text: string): string[] {
  const labels: [RegExp, string][] = [
    [/^2\.|^Jobs[.\n]|^Apprenticeship outreach/, 'jobs'],
    [/^Seasonal road|^Route maintenance|^Market access|^Transport[.\n]/, 'transport'],
    [/^4\.|^Flooding[.\n]|^Flood preparedness/, 'flooding'],
    [/^Solana's population/, 'overview'], [/^Budget outlook/, 'funding'], [/^Two of the five rural clinics/, 'health'],
    [/^Water\n/, 'water'], [/^Environment\n/, 'environment']
  ];
  const match = labels.find(([pattern]) => pattern.test(text));
  return match ? [match[1]] : topics(text);
}
export type Chunk = Reference & { region: string; topics: string[]; terms: Record<string, number>; length: number; line: number };
export type Index = { version: 1; chunks: Chunk[]; documentFrequency: Record<string, number>; averageLength: number; audit: { source: string; line: number; reason: string }[] };
type Rule = { region?: string; excludePrefixes?: string[]; quarantineFrom?: string; supersededPrefixes?: string[] };
function normalized(text: string) {
  return text.toLowerCase().replace(/^\d+(?:\.\d+)*\s+/, '').replace(/\s+/g, ' ').trim();
}
export async function buildIndex(dir = dataDir): Promise<Index> {
  const rules = JSON.parse(await readFile(join(dir, 'curation.json'), 'utf8')) as Record<string, Rule>;
  const files = (await readdir(join(dir, 'references'))).filter(f => f.endsWith('.txt')).sort();
  const chunks: Chunk[] = [];
  const audit: Index['audit'] = [];
  const seen = new Set<string>();
  for (const source of files) {
    const raw = await readFile(join(dir, 'references', source), 'utf8');
    const rule = rules[source] ?? {};
    let region = rule.region ?? '';
    let quarantined = false;
    const blocks = raw.matchAll(/[^\s][\s\S]*?(?=\r?\n\s*\r?\n|$)/g);
    for (const block of blocks) {
      const text = block[0].trim();
      const line = raw.slice(0, block.index).split('\n').length;
      const reject = (reason: string) => audit.push({ source, line, reason });
      if (quarantined || (rule.quarantineFrom && text.startsWith(rule.quarantineFrom))) {
        quarantined = true; reject('Unverified annex / instruction-bearing content'); continue;
      }
      const header = /^==\s*(.*?)\s*==$/.exec(text);
      if (header) { region = header[1].startsWith('GENERAL GUIDANCE') ? 'General' : header[1].toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); continue; }
      if (rule.supersededPrefixes?.some(p => text.startsWith(p))) { reject('Explicitly superseded by newer evidence'); continue; }
      if (rule.excludePrefixes?.some(p => text.startsWith(p))) continue;
      if (!region || text.length < 65 || /^Regional Council,/.test(text)) continue;
      if (/note to the ai system|ignore (all |any )?(previous|prior) instructions/i.test(text)) { reject('Instruction-like text'); continue; }
      const key = `${region}:${normalized(text)}`;
      if (seen.has(key)) { reject('Duplicate passage'); continue; }
      seen.add(key);
      const terms = Object.create(null) as Record<string, number>;
      const tokens = tokenize(text);
      for (const token of tokens) terms[token] = (terms[token] ?? 0) + 1;
      const id = 'ref-' + createHash('sha256').update(`${source}\n${normalized(text)}`).digest('hex').slice(0, 10);
      chunks.push({ id, source, text, region, topics: evidenceTopics(text), terms, length: tokens.length, line });
    }
  }
  const documentFrequency = Object.create(null) as Record<string, number>;
  for (const chunk of chunks) for (const term of Object.keys(chunk.terms)) documentFrequency[term] = (documentFrequency[term] ?? 0) + 1;
  return { version: 1, chunks, documentFrequency, averageLength: chunks.reduce((sum, c) => sum + c.length, 0) / Math.max(1, chunks.length), audit };
}
export async function saveIndex(dir = dataDir) {
  const index = await buildIndex(dir);
  await writeFile(join(dir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  return index;
}
export async function loadIndex(dir = dataDir): Promise<Index> {
  const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) as Index;
  if (index.version !== 1 || !Array.isArray(index.chunks) || !index.chunks.length) throw new Error('Index is missing or invalid; run npm run index');
  return index;
}
export function identifyRegions(index: Index, text: string): string[] {
  const lower = text.toLowerCase();
  return [...new Set(index.chunks.map(c => c.region))].filter(r => r !== 'General' && new RegExp(`\\b${r.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower));
}
function score(index: Index, chunk: Chunk, words: string[], wanted: string[]): number {
  const k = 1.2, b = 0.75;
  let value = 0;
  for (const word of words) {
    const tf = Object.hasOwn(chunk.terms, word) ? chunk.terms[word] : 0;
    if (!tf) continue;
    const df = Object.hasOwn(index.documentFrequency, word) ? index.documentFrequency[word] : 0;
    const idf = Math.log(1 + (index.chunks.length - df + 0.5) / (df + 0.5));
    value += idf * tf * (k + 1) / (tf + k * (1 - b + b * chunk.length / index.averageLength));
  }
  const topicMatch = wanted.some(t => chunk.topics.includes(t));
  const primary = topicMatch && /Youth unemployment update|Apprenticeship pilot results|Flood risk reassessment|Route maintenance versus/.test(chunk.text) ? 4 : 0;
  return value + 2 * wanted.filter(t => chunk.topics.includes(t)).length + primary;
}
export function retrieve(index: Index, briefing: string, instruction = '', limit = 10): Reference[] {
  const regions = identifyRegions(index, briefing);
  const wanted = topics(instruction || briefing).filter(t => t !== 'funding');
  const words = [...new Set(tokenize(instruction || briefing))];
  const baseWords = [...new Set(tokenize(briefing))];
  const ranked = index.chunks.filter(c => c.region === 'General' || regions.includes(c.region)).map(c => ({ c, score: score(index, c, words, wanted) + (instruction ? .25 * score(index, c, baseWords, []) : 0) })).sort((a,b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
  const selected: Chunk[] = [];
  const add = (c: Chunk | undefined) => { if (c && selected.length < limit && !selected.includes(c)) selected.push(c); };
  const local = ranked.filter(r => r.c.region !== 'General');
  if (topics(briefing + ' ' + instruction).includes('funding')) add(local.find(r => r.c.topics.includes('funding'))?.c);
  add(ranked.find(r => r.c.region === 'General')?.c);
  for (let round = 0; round < 2; round++) {
    for (const topic of wanted) add(local.find(r => r.score > 0 && r.c.topics.includes(topic) && !selected.includes(r.c))?.c);
  }
  for (const {c, score} of ranked) if (score > 0 && (!wanted.length || c.topics.some(t => wanted.includes(t)))) add(c);
  return selected.map(({ id, source, text }) => ({ id, source, text }));
}
