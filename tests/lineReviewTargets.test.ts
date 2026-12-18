import test from 'node:test';
import assert from 'node:assert/strict';
import { lineReviewTargets, chooseReviewEntry, unifiedLineReviewScope } from '../src/lib/lineReviewTargets.ts';
import type { DiffRow } from '../src/lib/types.ts';

const both: DiffRow = {kind:'equal', oldLine:'', newLine:'', oldNum:7, newNum:9};

test('unified common lines preserve both distinct source identities', () => {
  assert.deepEqual(lineReviewTargets(both), [
    { side:'original', line:7, key:'original:7' }, { side:'changed', line:9, key:'changed:9' },
  ]);
  assert.deepEqual(lineReviewTargets(both, 'original'), [{side:'original',line:7,key:'original:7'}]);
  assert.deepEqual(lineReviewTargets(both, 'changed'), [{side:'changed',line:9,key:'changed:9'}]);
});

test('hidden context or missing sides do not offer fictitious line note anchors', () => {
  assert.deepEqual(lineReviewTargets({...both,kind:'gap'}), []);
  assert.deepEqual(lineReviewTargets({...both,kind:'deleted',newLine:null,newNum:null}),
    [{side:'original',line:7,key:'original:7'}]);
  assert.deepEqual(lineReviewTargets({...both,oldNum:0,newNum:-1}), []);
});

test('a selected line remains the single keyboard entry while mounted', () => {
  const entry = lineReviewTargets(both);
  const rows = [{index:3,targets:entry}, {index:4,targets:lineReviewTargets({...both,oldNum:8,newNum:10})}];
  assert.equal(chooseReviewEntry(rows,'changed:9',4), 'changed:9');
  assert.equal(chooseReviewEntry(rows,'changed:2',4), 'original:8');
  assert.equal(chooseReviewEntry(rows,null,100), 'original:7');
  assert.equal(chooseReviewEntry([],null,null), null);
});

test('modified and separately rendered ignored rows do not target the opposite side', () => {
  const modified: DiffRow = {...both,kind:'modified',oldLine:'old',newLine:'new'};
  assert.equal(unifiedLineReviewScope(modified,'-',0,false), 'original');
  assert.equal(unifiedLineReviewScope(modified,'+',1,false), 'changed');
  const ignored: DiffRow = {...both,oldLine:'UPPER',newLine:'upper'};
  assert.equal(unifiedLineReviewScope(ignored,'',0,true), 'original');
  assert.equal(unifiedLineReviewScope(ignored,'',1,true), 'changed');
  assert.equal(unifiedLineReviewScope(ignored,'',0,false), 'both');
});
