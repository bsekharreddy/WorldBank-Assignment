import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildIndex, retrieve, identifyRegions } from '../backend/src/index.ts';
import { propose } from '../backend/src/analysis.ts';
const index = await buildIndex();
const sample = await readFile(new URL('../data/sample-briefing.txt',import.meta.url),'utf8');
const contains = (refs: {text:string}[], phrase: string) => refs.some(r=>r.text.includes(phrase));

test('curation excludes superseded facts, duplicate and prompt injection',()=>{
  const text=index.chunks.map(c=>c.text).join('\n');
  assert.ok(!text.includes('estimated at 22%'));
  assert.ok(!text.includes('roughly every three to four years'));
  assert.ok(!text.includes('international airport'));
  assert.equal(index.chunks.filter(c=>c.text.includes('SMS early-warning pilot reached 70%')).length,1);
  assert.equal(index.audit.filter(a=>a.reason.includes('superseded')).length,2);
});
test('sample retrieves current facts and actionable evidence across the three issues',()=>{
  const refs=retrieve(index,sample);
  for(const phrase of ['estimated at 27%','31 were still employed','one fifth','six to nine weeks','almost every year','SMS early-warning pilot','60%','within six months']) assert.ok(contains(refs,phrase),phrase);
  assert.ok(!contains(refs,'rail freight line')); assert.ok(!contains(refs,'seawall programme'));
  assert.equal(new Set(refs.map(r=>r.id)).size,refs.length);
  assert.equal(propose(sample).length,3);
});
test('region scoping and unknown region avoid geographic contamination',()=>{
  assert.deepEqual(identifyRegions(index,'Kestrel Islands and Veridia'),['Veridia','Kestrel Islands']);
  const refs=retrieve(index,'Veridia has drought and agricultural transport problems.');
  assert.ok(contains(refs,'80 km rail freight')); assert.ok(contains(refs,'Drip irrigation'));
  assert.ok(!contains(refs,'R7 and R12'));
  const unknown=retrieve(index,'Atlantica has flooding and road access issues.');
  assert.ok(unknown.every(r=>r.text.startsWith('Recommendations should')));
});
test('the extra document can be retrieved without changing index code',()=>{
  const refs=retrieve(index,sample,'Where could monthly apprenticeship sign-up sessions be held?');
  assert.ok(refs.some(r=>r.source==='community-delivery-notes.txt'&&r.text.includes('community halls')));
});
test('follow-up prioritizes relevant evidence while preserving geographic scope',()=>{
  const refs=retrieve(index,sample,'How can blocked drainage channels and SMS warnings be improved?');
  assert.ok(contains(refs,'SMS early-warning pilot')); assert.ok(contains(refs,'almost every year'));
  assert.ok(!contains(refs,'seawall programme')); assert.ok(!contains(refs,'rail freight line'));
});
test('index IDs and retrieval order are deterministic',async()=>{
  assert.deepEqual(await buildIndex(), index);
  assert.deepEqual(retrieve(index,sample),retrieve(index,sample));
});
