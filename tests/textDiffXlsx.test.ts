import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { computeDiff } from '../src/lib/diffEngine';
import { DEFAULT_OPTIONS, type DiffResult } from '../src/lib/types';
import { buildTextDiffXlsx } from '../src/lib/textDiffXlsx';

const options = { ...DEFAULT_OPTIONS, context: 0 as const, ignoreCase: true };
const original = 'abc\n=1+1\n <a>&\t_x0041_ \n';
const changed = 'ABC\n@SUM(1)\n <a>&\t_x0041_ \n\u0001😃\n';
const result = computeDiff(original, changed, options);
const args = { result, options, oldName: '=unsafe.txt', newName: 'Δ.txt' };
const workbook = buildTextDiffXlsx(args);

// Read the actual ZIP, CRCs, relationships, XML structure and stored values using
// an implementation independent of the writer (stdlib only, available in CI).
function readStoredEntry(bytes: Uint8Array, path: string): string {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let i = 0;
  while (v.getUint32(i, true) === 0x04034b50) {
    assert.equal(v.getUint16(i + 8, true), 0);
    const size = v.getUint32(i + 18, true), nameLength = v.getUint16(i + 26, true);
    const name = decoder.decode(bytes.subarray(i + 30, i + 30 + nameLength));
    i += 30 + nameLength + v.getUint16(i + 28, true);
    if (name === path) return decoder.decode(bytes.subarray(i, i + size));
    i += size;
  }
  throw new Error('Missing ' + path);
}
const sheet = readStoredEntry(workbook, 'xl/worksheets/sheet1.xml');
assert.match(sheet, /r="C3" s="2" t="inlineStr"><is><t xml:space="preserve">=1\+1</);
assert.doesNotMatch(sheet, /<f>|<hyperlink/);
assert.ok(sheet.includes('⟪U+0001⟫😃'));
assert.ok(sheet.includes('&lt;a&gt;&amp;'));
assert.ok(readStoredEntry(workbook, 'xl/worksheets/sheet2.xml').includes('Ignore case'));
const check = spawnSync('python3', ['-c', `
import io,sys,zipfile,xml.etree.ElementTree as E
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
assert len(z.namelist())==len(set(z.namelist()))
assert not any('vba' in n or 'externalLink' in n for n in z.namelist())
for name in z.namelist(): E.fromstring(z.read(name))
ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
def sheet(name):
  root=E.fromstring(z.read(name)); assert not root.findall('.//s:f',ns)
  cells={c.attrib['r']: c for c in root.findall('.//s:c',ns)}
  return {k:(''.join(t.text or '' for t in c.findall('.//s:t',ns)) if c.get('t')=='inlineStr' else int(c.find('s:v',ns).text)) for k,c in cells.items()}
a=sheet('xl/worksheets/sheet1.xml'); meta=sheet('xl/worksheets/sheet2.xml')
assert [a[q+'1'] for q in 'ABCDE']==['Status','Original line','Original text','Changed line','Changed text']
assert [a[q+'2'] for q in 'ABCDE']==['Unchanged',1,'abc',1,'ABC']
assert a['C3']=='=1+1' and a['E3']=='@SUM(1)'
assert a['C4']==a['E4']==' <a>&\\t_x0041_ '
assert 'B5' not in a and 'C5' not in a and a['E5']=='⟪U+0001⟫😃'
vals=list(meta.values()); assert '=unsafe.txt' in vals and 'Δ.txt' in vals
assert any('Ignore case' in str(v) for v in vals)
assert any('all aligned lines' in str(v).lower() for v in vals)
for name in (n for n in z.namelist() if n.endswith('.rels')):
  assert all(el.get('TargetMode')!='External' for el in E.fromstring(z.read(name)))
`], { input: workbook });
// Keep the Node suite portable; CI's Python additionally verifies XML and CRCs.
if ((check.error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
  assert.ifError(check.error);
  assert.equal(check.status, 0, String(check.stderr));
}
assert.deepEqual(workbook, buildTextDiffXlsx(args));
assert.throws(() => buildTextDiffXlsx({ ...args, result: { ...result, aborted: true } }), /complete/i);
assert.throws(() => buildTextDiffXlsx({ ...args, result: { ...result, rows: result.rows.slice(1) } }), /complete/i);
const gap: DiffResult = { ...result, rows: [{ ...result.rows[0], kind: 'gap' }] };
assert.throws(() => buildTextDiffXlsx({ ...args, result: gap }), /complete/i);
assert.throws(() => buildTextDiffXlsx({ ...args, oldName: 'x'.repeat(32768) }), /32,767/);
assert.throws(() => buildTextDiffXlsx({ ...args, oldName: '\u0000'.repeat(10000) }), /32,767/);
const huge = { ...result, rows: Array.from({ length: 100001 }, () => result.rows[0]) };
assert.throws(() => buildTextDiffXlsx({ ...args, result: huge }), /100,000/);
// Exercise the encoded-size budget rather than only checking row/cell limits.
const long = '&'.repeat(10000);
const many = Array.from({ length: 200 }, (_, index) => ({
  ...result.rows[0], oldNum: index + 1, newNum: index + 1, oldLine: long, newLine: long,
}));
assert.throws(() => buildTextDiffXlsx({ ...args, result: { ...result, rows: many } }), /16 MiB/);
const empty = computeDiff('', '', options);
assert.ok(buildTextDiffXlsx({ ...args, result: empty }).length);
console.log('Text comparison Excel export tests passed.');
