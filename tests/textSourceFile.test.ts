import assert from 'node:assert/strict';
import test from 'node:test';
import { readTextSourceFile } from '../src/lib/textSourceFile';

test('text source reader preserves UTF-8, line endings and extensionless files', async () => {
  const original = '你好\r\ntext\n';
  assert.equal(await readTextSourceFile(new File([original], 'Dockerfile')), original);
  const json = '{"image":"example.png"}';
  assert.equal(await readTextSourceFile(new File([json], 'config.json', { type: 'application/octet-stream' })), json);
  assert.equal(await readTextSourceFile(new File([], 'empty.txt')), '');
});

test('printable prose that starts with an image version name is still text', async () => {
  for (const text of ['GIF89a is the version name.\n', 'GIF87a is older.\n', 'GIF89a\nVersion comparison', 'GIF89a — newer specification', 'RIFF has WEBP and other uses.\n']) {
    assert.equal(await readTextSourceFile(new File([text], 'notes.txt', { type: 'text/plain' })), text);
  }
});

test('text source reader rejects declared and recognizable image files', async () => {
  const mistakenImage = /Use a text file/;
  await assert.rejects(readTextSourceFile(new File(['image'], 'blob', { type: 'image/png' })), mistakenImage);
  await assert.rejects(readTextSourceFile(new File(['<svg/>'], 'diagram.SVG', { type: 'text/plain' })), mistakenImage);
  const png = new Uint8Array([137,80,78,71,13,10,26,10]);
  await assert.rejects(readTextSourceFile(new File([png], 'renamed.txt')), mistakenImage);
  const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0x80, 0, 0]);
  await assert.rejects(readTextSourceFile(new File([gif], 'renamed-gif.txt')), mistakenImage);
});

test('text source reader retains size limit and file-aware read errors', async () => {
  await assert.rejects(readTextSourceFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.txt')), /larger than the 10 MB limit/);
  const file = new File(['text default'], 'broken.txt');
  file.text = async () => { throw new Error('read failed'); };
  await assert.rejects(readTextSourceFile(file), /Could not read "broken.txt"/);
});
