// Packs dist/ into vault.zip for an admin upload (Admin > Plugins > Upload).
// The extension directory builds from source instead and never uses this ZIP.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function collect(dir, prefix, out) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) collect(full, rel, out);
    else out[rel] = new Uint8Array(readFileSync(full));
  }
  return out;
}

const files = collect(dist, '', {});
// ZIP entries carry a DOS time, which fflate takes from the Date's local
// fields: a fixed local time gives the same bytes in every time zone.
const zip = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1, 0, 0, 0) });
const target = path.join(root, 'vault.zip');
writeFileSync(target, zip);
console.log(`vault.zip: ${Object.keys(files).length} files, ${zip.length} bytes`);
