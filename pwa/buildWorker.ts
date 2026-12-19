import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

const manifestSlot = '/* @build:precache */ { version: "", files: [] }';

// Include the public app artwork, never unrelated files copied from public/.
// Unlike scanning dist/assets, Rollup's bundle keys cannot pick up stale chunks.
async function iconsUnder(root: string, relative = 'icons'): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
    const path = relative + '/' + entry.name;
    if (entry.isDirectory()) files.push(...await iconsUnder(root, path));
    else if (entry.isFile()) files.push(path);
    else throw new Error('Expected static icon file in output: ' + path);
  }
  return files;
}

export async function emitOfflineWorker(outDir: string, bundleNames: string[], templatePath: URL | string) {
  const template = await readFile(templatePath, 'utf8');
  if (template.split(manifestSlot).length !== 2) throw new Error('Missing or ambiguous worker manifest slot');
  const names = new Set(['index.html', 'favicon.svg', 'manifest.webmanifest', ...await iconsUnder(outDir)]);
  for (const name of bundleNames) {
    if (name.endsWith('.map')) continue; // source maps are not app runtime assets
    if (!names.has(name) && !name.startsWith('assets/')) throw new Error('Unexpected app bundle path: ' + name);
    names.add(name);
  }
  const files = await Promise.all([...names].sort().map(async (name) => {
    // Keep manifest keys unambiguous as both relative URL paths and file paths.
    if (!name.split('/').every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part))) {
      throw new Error('Unsafe app asset path: ' + name);
    }
    const bytes = await readFile(join(outDir, name));
    const integrity = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
    return [name, integrity];
  }));
  // Logic-only and same-filename changes both need a separate install cache.
  const version = createHash('sha256').update(JSON.stringify([template, files])).digest('hex');
  const script = template.replace(manifestSlot, () => JSON.stringify({ version, files }));
  await writeFile(join(outDir, 'sw.js'), script);
}

export function offlineShell(): Plugin {
  let root = '';
  return {
    name: 'difflens-offline-shell',
    apply: 'build',
    configResolved(config) { root = config.root; },
    writeBundle: {
      order: 'post',
      async handler(options, bundle) {
        if (!options.dir) throw new Error('Offline shell requires a build output directory');
        await emitOfflineWorker(resolve(root, options.dir), Object.keys(bundle), join(root, 'pwa/sw.template.js'));
      },
    },
  };
}
