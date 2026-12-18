import test from 'node:test';
import assert from 'node:assert/strict';
import { createComparisonSession } from '../src/lib/session';
import { persistSavedShareDraft, sameSaveWorkspace } from '../src/lib/savedShareDraft';
import { DEFAULT_OPTIONS } from '../src/lib/types';
import { storageKeys } from '../src/lib/storage';

test('promoting a shared comparison restores the same options, controls and saved revision', () => {
  const options = { ...DEFAULT_OPTIONS, ignoreCase: true };
  const session = createComparisonSession({ name:'Test', oldText:'old\r\n',newText:'new\n', oldName:'old.txt', newName:'new.txt',
    oldReady:true,newReady:true, options, viewMode:'inline',wrap:false,lineNumbers:false,syntaxEnabled:false,syntaxLanguage:'python' });
  const entry = { id:'saved-1', name:session.name, savedAt:session.savedAt, autosave:true };
  const writes = new Map<string, unknown>();
  persistSavedShareDraft(session, entry, (key,value) => writes.set(key,value));
  assert.deepEqual(writes.get(storageKeys.options), options);
  assert.equal(writes.get(storageKeys.viewMode),'inline');
  assert.equal(writes.get(storageKeys.wrap),false);
  assert.equal(writes.get(storageKeys.lineNumbers),false);
  assert.equal(writes.get(storageKeys.syntax),false);
  assert.deepEqual(writes.get(storageKeys.draft),{
    oldText:'old\r\n',newText:'new\n', names:{old:'old.txt',new:'new.txt'},ready:{old:true,new:true},
    compared:true,savedId:'saved-1',savedRevision:session.savedAt,sessionName:null,syntaxLanguage:'python',
  });
});
test('save completion cannot adopt a replacement, intervening edit, or switched mode', () => {
  const snapshot = {oldText:'a',newText:'b'};
  const initial = {generation:4,snapshot,fromShare:true,compared:true,type:'text' as const};
  assert.equal(sameSaveWorkspace(initial,{...initial}),true);
  assert.equal(sameSaveWorkspace(initial,{...initial,generation:5}),false);
  assert.equal(sameSaveWorkspace(initial,{...initial,snapshot:{...snapshot}}),false);
  assert.equal(sameSaveWorkspace(initial,{...initial,type:'image'}),false);
  assert.equal(sameSaveWorkspace(initial,{...initial,fromShare:false}),false);
  assert.equal(sameSaveWorkspace(initial,{...initial,compared:false}),false);
});
