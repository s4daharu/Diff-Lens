// Width includes its line ending; only ASCII so byte lengths are exact in UTF-8.
export const MiB = 1024 * 1024;
export const cases = Object.freeze({
  smoke: { bytes: 64 * 1024, width: 128 },
  'sparse-5': { bytes: 5 * MiB, width: 256 },
  'sparse-9.5': { bytes: 9.5 * MiB, width: 256 },
  'crlf-10': { bytes: 10 * MiB, width: 256, crlf: true },
  'wide-10': { bytes: 10 * MiB, width: 8 * 1024 },
  'dense-9.5': { bytes: 9.5 * MiB, width: 256, dense: true },
  'over-limit': { bytes: 10 * MiB + 1, reject: true },
});

export function fixture(spec, changed) {
  if (spec.reject) return Buffer.alloc(spec.bytes, 65);
  const { bytes, width, crlf = false, dense = false } = spec;
  if (bytes % width !== 0 || width < 64) throw Error('Use complete, fixed-width records');
  const n = bytes / width;
  const interval = dense ? 2 : Math.max(1, Math.floor(n / 8));
  const row = Buffer.alloc(width, ' request ok latency=011ms');
  row.write('00000000 INFO  api GET /item request=OK ');
  row.write(crlf ? '\r\n' : '\n', width - (crlf ? 2 : 1));
  const result = Buffer.allocUnsafe(bytes);
  for (let i = 0; i < n; i++) {
    row.write(i.toString(16).padStart(8, '0'), 0, 8);
    row.write(changed && i % interval === 0 ? 'WARN' : 'INFO', 9, 4);
    row.copy(result, i * width);
  }
  return result;
}
