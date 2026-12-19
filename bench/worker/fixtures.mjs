// ASCII log records keep UTF-8 upload byte counts exact. Both sides share the
// same delimiters; sparse/dense changes alter record content, not its width.
export const MiB = 1024 ** 2;
export const shapes = ['equal', 'sparse', 'dense'];
export const endings = ['lf', 'crlf'];

export function makeFixture({ size, eol, shape }) {
  if (!Number.isSafeInteger(size) || size < 1024 || size > 20 * MiB ||
      !endings.includes(eol) || !shapes.includes(shape)) {
    throw new RangeError('Expected 1 KiB–20 MiB per side, a known ending and a known shape');
  }
  const sep = eol === 'crlf' ? '\r\n' : '\n';
  const before = Buffer.alloc(size);
  const after = Buffer.alloc(size);
  const paths = ['/api/catalog', '/health/ready', '/assets/index.css', '/api/orders/summary'];
  let offset = 0;
  let changedRows = 0;
  for (let i = 0; offset < size; i++) {
    const id = String(i).padStart(7, '0');
    const line = `2026-01-01T00:00:00Z INFO request=${id} method=GET path=${paths[i % paths.length]} status=200 latency_ms=${(i * 13) % 1000} region=eu-west`;
    const length = Math.min(size - offset, line.length + sep.length);
    // If the last record is partial, omit the entire separator rather than
    // leaving a lone CR at the byte boundary of a CRLF workload.
    const record = length === line.length + sep.length ? line + sep : (line + ' ').slice(0, length);
    before.write(record, offset, length, 'ascii');
    const changed = shape !== 'equal' && i % (shape === 'dense' ? 2 : 127) === 0;
    const replacement = changed ? record.replace(' INFO ', ' WARN ') : record;
    after.write(replacement, offset, length, 'ascii');
    changedRows += Number(replacement !== record);
    offset += length;
  }
  return { oldText: before.toString('ascii'), newText: after.toString('ascii'), changedRows };
}
