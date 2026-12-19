import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const publicDir = new URL('../public/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', publicDir), 'utf8'));

test('an installed app launches at the clean deployment root, even from a shared link', () => {
  assert.equal(manifest.display, 'standalone');
  for (const path of ['/', '/Diff-Lens/']) {
    const home = new URL(path, 'https://example.test');
    const page = new URL('?private=1#comparison', home);
    const manifestURL = new URL('manifest.webmanifest', page);
    const start = new URL(manifest.start_url, manifestURL);
    const scope = new URL(manifest.scope, manifestURL);
    // Explicit manifest IDs resolve against the start URL's ORIGIN, not its
    // directory. Leave the ID at its default (the stable, clean start URL)
    // so other project sites on the same origin do not claim this install.
    const id = manifest.id ? new URL(manifest.id, start.origin) : start;
    assert.equal(scope.href, home.href);
    assert.equal(start.href, home.href);
    assert.equal(id.href, home.href);
  }
});

test('both desktop install icons are real PNGs with the advertised dimensions', () => {
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((entry: {sizes: string}) => entry.sizes === `${size}x${size}`);
    assert.equal(icon?.type, 'image/png');
    assert.match(icon.src, /^\.\/icons\/[\w-]+\.png$/);
    const file = readFileSync(new URL(icon.src, publicDir));
    assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(file.toString('ascii', 12, 16), 'IHDR');
    assert.equal(file.readUInt32BE(16), size);
    assert.equal(file.readUInt32BE(20), size);
  }
});
