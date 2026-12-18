import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** Caller opens Review comparison on a fresh, computed comparison with two original lines. */
export async function checkTextReview(page) {
  const dialog = page.getByRole('dialog', { name: 'Review comparison' });
  await dialog.waitFor();
  await dialog.getByLabel('Source', { exact: true }).selectOption('original');
  await dialog.getByLabel('Line number', { exact: true }).fill('2');
  const note = '<b>Literal line 2 note</b>';
  await dialog.getByLabel('Note', { exact: true }).fill(note);
  await dialog.getByRole('button', {name: 'Add line note', exact: true}).click();
  const card = dialog.getByRole('list', {name: 'Line notes'}).getByRole('listitem');
  await card.waitFor();
  assert.equal(await card.locator('p').innerText(), note);
  assert.equal(await card.locator('p b').count(), 0);
  await card.getByRole('button', { name: 'Edit note on Original line 2' }).click();
  await card.getByLabel('Update note').fill('Reviewed on line 2');
  await card.getByRole('button', {name: 'Save note'}).click();
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', {name: 'Download attached notes'}).click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), 'comparison.difflens-notes.json');
  const bytes = await readFile(await file.path());
  const data = JSON.parse(bytes);
  assert.deepEqual(data.notes, [{ side: 'original', line: 2, body: 'Reviewed on line 2' }]);
  assert.ok(/^[a-f0-9]{64}$/.test(data.sources.original));
  await card.getByRole('button', { name: 'Remove note on Original line 2' }).click();
  await card.waitFor({state: 'hidden'});
  const select = () => dialog.getByLabel('Notes file', {exact:true}).setInputFiles({
    name:file.suggestedFilename(), mimeType:'application/json',buffer:bytes,
  });
  await select();
  await dialog.getByRole('button', {name:'Cancel import'}).click();
  assert.equal(await card.count(),0);
  await select();
  await dialog.getByRole('button', {name:'Import verified notes'}).click();
  await card.waitFor();
  assert.equal(await card.locator('p').innerText(),'Reviewed on line 2');
}
