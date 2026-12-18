import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  prepareSummaryInput, runOnDeviceSummary, getSummarizer, MAX_SUMMARY_INPUT,
  type LocalSummarizerFactory, type LocalSummarizerSession,
} from '../src/lib/onDeviceSummary';
import type { DiffResult, DiffRow } from '../src/lib/types';
const eq: DiffRow = {kind:'equal', oldNum:1, newNum:1, oldLine:'PRIVATE context', newLine:'PRIVATE context'};
const first: DiffRow = {kind:'modified', oldNum:2, newNum:2, oldLine:'one', newLine:'two'};
const last: DiffRow = {kind:'added', oldNum:null, newNum:3, oldLine:null, newLine:''};
const other: DiffRow = {kind:'deleted', oldNum:4, newNum:null, oldLine:'unrelated', newLine:null};
const complete = (rows: DiffRow[]): DiffResult => ({rows, stats:{oldLines:3,newLines:3,added:1,changed:1,removed:1,unchanged:1}, aborted:false, timeMs:4});
test('sends only changed lines with side labels; preserves true empty lines', () => {
  const x=prepareSummaryInput(complete([eq,first,last,eq,other]), null);
  assert.ok(x.ok); assert.match(x.text,/Original 2: one/); assert.match(x.text,/Changed 2: two/);
  assert.match(x.text,/Changed 3: /); assert.doesNotMatch(x.text,/PRIVATE/); assert.equal(x.rows,3);
});
test('selection uses exact accepted rows, cannot span a gap, equal, or another moved block', () => {
  const r=complete([eq,first,last,eq,other]);
  const s=prepareSummaryInput(r,{first,last}); assert.ok(s.ok); assert.doesNotMatch(s.text,/unrelated/);
  for (const selection of [{first:{...first},last},{first,last:other},{first:last,last:first},{first:eq,last:first}])
    assert.equal(prepareSummaryInput(r,selection).ok,false);
  const moved={...last,moveId:2,moveRole:'to' as const};
  assert.equal(prepareSummaryInput(complete([first,moved]),{first,last:moved}).ok,false);
});
test('declines incomplete, filtered-view placeholders, unchanged, unknown and oversized inputs without truncation',()=>{
  assert.equal(prepareSummaryInput({...complete([first]),aborted:true},null).ok,false);
  assert.equal(prepareSummaryInput({...complete([first]),stats:null},null).ok,false);
  assert.equal(prepareSummaryInput(complete([first,{...eq,kind:'gap'}]),null).ok,false);
  assert.equal(prepareSummaryInput(complete([eq]),null).ok,false);
  assert.equal(prepareSummaryInput(complete([{...first,newLine:'x'.repeat(MAX_SUMMARY_INPUT)}]),null).ok,false);
});
test('unsupported browsers and partially implemented APIs cannot start a session',()=>{
  assert.equal(getSummarizer({}),null);assert.equal(getSummarizer({Summarizer:{create(){}}}),null);
});
function fakeSession(summarize: LocalSummarizerSession['summarize'], destroyed:()=>void): LocalSummarizerSession {
 return {summarize,destroy:destroyed};
}
function provider(create: LocalSummarizerFactory['create']): LocalSummarizerFactory {
 return {create,availability:async()=>'available'};
}
test('generation is local, synchronous user gesture starts create, bounded text only; always destroys model object',async()=>{
 let calls=0, frees=0;
 const f=provider(async opts=>{
    calls++;assert.equal(opts.format,'plain-text');
    return fakeSession(async(text,{signal})=>{assert.equal(text,'Original 2: one');assert.equal(signal.aborted,false);return '<img> literal';},()=>{frees++;});
 });
 const p=runOnDeviceSummary(f,'Original 2: one',new AbortController().signal);assert.equal(calls,1);
 assert.equal(await p,'<img> literal');assert.equal(frees,1);
});
test('a late-created session is destroyed without starting generation on cancelled comparison',async()=>{
 const ctrl=new AbortController();let frees=0,runs=0;let finish!:(s:LocalSummarizerSession)=>void;
 const p=runOnDeviceSummary(provider(()=>new Promise(resolve=>{finish=resolve;})),'safe',ctrl.signal);
 ctrl.abort();finish(fakeSession(async()=>{runs++;return 'no';},()=>{frees++;}));
 await assert.rejects(p);assert.equal(runs,0);assert.equal(frees,1);
});
test('active session destroyed on cancel; rejects late output or empty generation',async()=>{
 let frees=0; let finish!:(s:string)=>void;
 const ctrl=new AbortController();
 const p=runOnDeviceSummary(provider(async()=>fakeSession(()=>new Promise(resolve=>{finish=resolve;}),()=>{frees++;})),'safe',ctrl.signal);
 await new Promise(resolve=>setTimeout(resolve,0));
 ctrl.abort();assert.equal(frees,1);finish('stale');await assert.rejects(p);assert.equal(frees,1);
 const bad=provider(async()=>fakeSession(async()=>'   ',()=>{frees++;}));
 await assert.rejects(runOnDeviceSummary(bad,'safe',new AbortController().signal));assert.equal(frees,2);
});
test('empty and oversized inputs cannot initiate model download even via adapter',async()=>{
 let calls=0;const f=provider(async()=>{calls++;throw Error('unexpected');});
 for (const s of ['', 's'.repeat(MAX_SUMMARY_INPUT+1)]) await assert.rejects(runOnDeviceSummary(f,s,new AbortController().signal));
 assert.equal(calls,0);
});
