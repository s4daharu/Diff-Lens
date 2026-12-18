// A text report, not a spreadsheet reader or a replayable patch. Writes a small
// fixed OPC package: no formulas, external relationships, macros or raw HTML.
import { describeReportOptions } from './report';
import type { DiffOptions, DiffResult, DiffRow } from './types';

export const TEXT_DIFF_XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_ROWS = 100_000;
const MAX_XML_BYTES = 16 * 1024 * 1024;
const MAX_CELL_UNITS = 32_767;
const encoder = new TextEncoder();
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packRel = 'http://schemas.openxmlformats.org/package/2006/relationships';

interface TextDiffWorkbook {
  result: DiffResult;
  options: DiffOptions;
  oldName?: string | null;
  newName?: string | null;
}

const cellLimit = 'Excel cannot represent a report cell longer than 32,767 UTF-16 units. Use the session export instead.';
const incomplete = 'Export requires a complete text comparison, not a filtered, collapsed, or incomplete row list.';

function inlineText(raw: string): string {
  if (raw.length > MAX_CELL_UNITS) throw new Error(cellLimit);
  // Only XML 1.0-forbidden characters (including isolated UTF-16 surrogates)
  // get a visible marker; do not silently drop data or forward invalid XML.
  // oxlint-disable-next-line no-control-regex -- the XML 1.0 text alphabet is intentional.
  const safe = raw.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,
    (ch) => `⟪U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟫`);
  if (safe.length > MAX_CELL_UNITS) throw new Error(cellLimit);
  if ((safe.match(/\n/g)?.length ?? 0) > 253)
    throw new Error('Excel cannot represent more than 253 line breaks in a single cell. Use the session export instead.');
  const t = (s: string) => '<t xml:space="preserve">' + s.replace(/[<>&\r]/g, ch =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&#13;') + '</t>';
  // Excel interprets _xHHHH_ tokens specially in an ST_Xstring. Keep literal
  // user spellings across two rich text runs without confusing simple readers.
  if (/_[xX][0-9a-fA-F]{4}_/.test(safe)) {
    return safe.split(/(?<=_)(?=[xX][0-9a-fA-F]{4}_)/).map(s => '<r>' + t(s) + '</r>').join('');
  }
  return t(safe);
}

type Cell = string | number | null;
function rowXml(number: number, cells: Cell[], styles: number[] = []): string {
  const body = cells.map((value, col) => {
    if (value === null) return '';
    const address = String.fromCharCode(65 + col) + number;
    const start = `<c r="${address}"${styles[col] ? ` s="${styles[col]}"` : ''}`;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value < 0) throw new Error(incomplete);
      return start + '><v>' + value + '</v></c>';
    }
    return start + ' t="inlineStr"><is>' + inlineText(value) + '</is></c>';
  }).join('');
  return `<row r="${number}">${body}</row>`;
}

interface Part { path: string; chunks: Uint8Array[]; length: number }
function encodePart(path: string, strings: Iterable<string>, budget: { left: number }): Part {
  const chunks: Uint8Array[] = [];
  let length = 0;
  let buffer = '';
  function flush() {
    if (!buffer) return;
    const b = encoder.encode(buffer);
    buffer = '';
    budget.left -= b.byteLength;
    if (budget.left < 0)
      throw new Error('This comparison exceeds the 16 MiB workbook export limit. Use the session export instead.');
    chunks.push(b);
    length += b.byteLength;
  }
  for (const s of strings) {
    buffer += s;
    if (buffer.length >= 32_768) flush();
  }
  flush();
  return { path, chunks, length };
}

function* comparisonSheet({ result }: TextDiffWorkbook): Generator<string> {
  yield xml + `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="25" customWidth="1"/><col min="2" max="2" width="16" customWidth="1"/><col min="3" max="3" width="64" customWidth="1"/><col min="4" max="4" width="16" customWidth="1"/><col min="5" max="5" width="64" customWidth="1"/></cols><sheetData>`;
  yield rowXml(1, ['Status', 'Original line', 'Original text', 'Changed line', 'Changed text'], [1,1,1,1,1]);
  const names = { equal: 'Unchanged', modified: 'Modified', deleted: 'Deleted', added: 'Added' } as const;
  const counts = { equal: 0, modified: 0, added: 0, deleted: 0 };
  let old = 0, changed = 0, number = 1;
  for (const row of result.rows) {
    if (row.kind === 'gap' || !Object.hasOwn(names, row.kind)) throw new Error(incomplete);
    const side = (line: 'oldLine' | 'newLine', num: 'oldNum' | 'newNum', missing: DiffRow['kind'], next: number) =>
      row.kind === missing ? row[line] === null && row[num] === null :
        typeof row[line] === 'string' && row[num] === next;
    if (!side('oldLine','oldNum','added',old + 1) || !side('newLine','newNum','deleted',changed + 1))
      throw new Error(incomplete);
    if (row.oldNum !== null) old++;
    if (row.newNum !== null) changed++;
    counts[row.kind]++;
    const move = row.moveRole === 'from' ? ' · moved from' : row.moveRole === 'to' ? ' · moved to' : '';
    yield rowXml(++number, [names[row.kind] + move, row.oldNum, row.oldLine, row.newNum, row.newLine],
      [0,0,row.kind === 'deleted' || row.kind === 'modified' ? 2 : 0,0,row.kind === 'added' || row.kind === 'modified' ? 3 : 0]);
  }
  const s = result.stats;
  if (!s || old !== s.oldLines || changed !== s.newLines || counts.equal !== s.unchanged ||
    counts.modified !== s.changed || counts.added !== s.added || counts.deleted !== s.removed) throw new Error(incomplete);
  yield '</sheetData></worksheet>';
}

function* reportSheet(input: TextDiffWorkbook): Generator<string> {
  const { result, options, oldName, newName } = input;
  const s = result.stats!;
  yield xml + `<worksheet xmlns="${main}"><cols><col min="1" max="1" width="26" customWidth="1"/><col min="2" max="2" width="100" customWidth="1"/></cols><sheetData>`;
  let n = 1;
  yield rowXml(n, ['Text comparison report','Value'], [1,1]);
  const fields: [string, string | number][] = [
    ['Original', oldName ?? 'Original'], ['Changed', newName ?? 'Changed'],
    ['Coverage','All aligned lines, including unchanged lines hidden by view context. No truncation.'],
    ['Status semantics','Status uses comparison options. Displayed text is the source line, not the ignored/normalized form.'],
    ['Format','Line text only, not a byte-for-byte source backup. XML-incompatible characters use visible ⟪U+XXXX⟫ markers.'],
    ['Original lines',s.oldLines], ['Changed-source lines',s.newLines], ['Unchanged',s.unchanged],
    ['Modified',s.changed], ['Added',s.added], ['Deleted',s.removed],
  ];
  for (const pair of fields) yield rowXml(++n, pair);
  for (const label of describeReportOptions(options)) yield rowXml(++n, ['Display option',label]);
  yield '</sheetData></worksheet>';
}

// Non-compressed ZIP32. Only fixed ASCII package names are accepted here. The
// XML budget keeps sizes and offsets below ZIP32 limits, with one output allocation.
const crcTable = Uint32Array.from({length: 256}, (_, x) => {
  for (let i = 0; i < 8; i++) x = (x & 1 ? 0xedb88320 : 0) ^ (x >>> 1);
  return x >>> 0;
});
function zip(parts: Part[]): Uint8Array<ArrayBuffer> {
  const records = parts.map(p => {
    let crc = 0xffffffff;
    for (const chunk of p.chunks) for (const b of chunk) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    return { p, name: encoder.encode(p.path), crc: (crc ^ 0xffffffff) >>> 0, offset: 0 };
  });
  const centralAt = records.reduce((n,r) => n + 30 + r.name.length + r.p.length,0);
  const centralSize = records.reduce((n,r) => n + 46 + r.name.length,0);
  const out = new Uint8Array(centralAt + centralSize + 22);
  const view = new DataView(out.buffer);
  let i = 0;
  const u16 = (v: number) => { view.setUint16(i,v,true); i+=2; };
  const u32 = (v: number) => { view.setUint32(i,v,true); i+=4; };
  const bytes = (v: Uint8Array) => { out.set(v,i); i+=v.length; };
  for (const r of records) {
    r.offset = i;
    u32(0x04034b50); u16(20); u16(0); u16(0); u16(0); u16(33); // DOS 1980-01-01
    u32(r.crc); u32(r.p.length); u32(r.p.length); u16(r.name.length); u16(0); bytes(r.name);
    for (const chunk of r.p.chunks) bytes(chunk);
  }
  for (const r of records) {
    u32(0x02014b50); u16(20); u16(20); u16(0); u16(0); u16(0); u16(33);
    u32(r.crc); u32(r.p.length); u32(r.p.length); u16(r.name.length);
    u16(0); u16(0); u16(0); u16(0); u32(0); u32(r.offset); bytes(r.name);
  }
  u32(0x06054b50); u16(0); u16(0); u16(parts.length); u16(parts.length);
  u32(centralSize); u32(centralAt); u16(0);
  return out;
}

const styles = xml + `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE3E3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4F4E7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function buildTextDiffXlsx(input: TextDiffWorkbook): Uint8Array<ArrayBuffer> {
  if (input.result.aborted || !input.result.stats) throw new Error(incomplete);
  if (input.result.rows.length > MAX_ROWS)
    throw new Error('Excel export is limited to 100,000 comparison rows. Use the session export instead.');
  const budget = { left: MAX_XML_BYTES };
  const part = (name: string, content: string) => encodePart(name,[content],budget);
  const relationship = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${rel}/${type}" Target="${target}"/>`;
  const types = [['workbook.xml','sheet.main'],['styles.xml','styles'],
    ['worksheets/sheet1.xml','worksheet'],['worksheets/sheet2.xml','worksheet']];
  return zip([
    part('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      types.map(([n,t]) => `<Override PartName="/xl/${n}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`).join('') + '</Types>'),
    part('_rels/.rels', xml + `<Relationships xmlns="${packRel}">` + relationship('rId1','officeDocument','xl/workbook.xml') + '</Relationships>'),
    part('xl/workbook.xml', xml + `<workbook xmlns="${main}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews><sheets><sheet name="Comparison" sheetId="1" r:id="rId1"/><sheet name="Report" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    part('xl/_rels/workbook.xml.rels', xml + `<Relationships xmlns="${packRel}">` + relationship('rId1','worksheet','worksheets/sheet1.xml') + relationship('rId2','worksheet','worksheets/sheet2.xml') + relationship('rId3','styles','styles.xml') + '</Relationships>'),
    part('xl/styles.xml',styles),
    encodePart('xl/worksheets/sheet1.xml',comparisonSheet(input),budget),
    encodePart('xl/worksheets/sheet2.xml',reportSheet(input),budget),
  ]);
}
