import assert from 'node:assert/strict';
import test from 'node:test';
import { makeFixture } from './fixtures.mjs';

for (const eol of ['lf', 'crlf']) {
  for (const shape of ['equal', 'sparse', 'dense']) {
    test(`deterministic exact-sized ${eol} ${shape} fixture`, () => {
      const size = 65537;
      const fixture = makeFixture({ size, eol, shape });
      assert.deepEqual(fixture, makeFixture({ size, eol, shape }));
      const separator = eol === 'crlf' ? '\r\n' : '\n';
      for (const value of [fixture.oldText, fixture.newText]) {
        assert.equal(Buffer.byteLength(value), size);
        assert.equal(value.replaceAll(separator, '').match(/[\r\n]/), null);
      }
      const oldLines = fixture.oldText.split(separator);
      const newLines = fixture.newText.split(separator);
      const changes = oldLines.filter((line, i) => line !== newLines[i]).length;
      assert.equal(changes, fixture.changedRows);
      if (shape === 'equal') assert.equal(changes, 0);
      if (shape === 'sparse') assert.ok(changes > 0 && changes < oldLines.length / 5);
      if (shape === 'dense') assert.ok(changes > oldLines.length / 3);
    });
  }
}
test('unsupported inputs fail before allocation', () => {
  for (const invalid of [{ size: -1 }, { size: Infinity }, { size: 2147483647 }, { shape: 'typo' }, { eol: 'typo' }]) {
    assert.throws(() => makeFixture({ size: 4096, eol: 'lf', shape: 'equal', ...invalid }));
  }
});
