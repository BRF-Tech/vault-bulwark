// Checks that package.json and manifest.json carry the same version and that
// CHANGELOG.md has a section for it.
//
//   node scripts/version.mjs                      the versions agree
//   node scripts/version.mjs 0.1.0                ...and they are 0.1.0
//   node scripts/version.mjs 0.1.0 notes.md       ...and write that version's
//                                                 CHANGELOG section to notes.md

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFileSync(path.join(root, name), 'utf8');

const pkg = JSON.parse(read('package.json')).version;
const manifest = JSON.parse(read('manifest.json')).version;
const [wanted, notesFile] = process.argv.slice(2);
const failures = [];

if (pkg !== manifest) failures.push(`package.json says ${pkg}, manifest.json says ${manifest}`);
if (wanted && wanted.replace(/^v/, '') !== manifest) failures.push(`expected ${wanted}, the sources say ${manifest}`);

const lines = read('CHANGELOG.md').split(/\r?\n/);
const start = lines.findIndex((l) => new RegExp(`^## ${manifest.replace(/\./g, '\\.')}(\\s|$)`).test(l));
let notes = '';
if (start < 0) {
  failures.push(`CHANGELOG.md has no "## ${manifest}" section`);
} else {
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  notes = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  if (!notes) failures.push(`CHANGELOG.md's "## ${manifest}" section is empty`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
if (notesFile) writeFileSync(notesFile, `${notes}\n`);
console.log(`version ${manifest}: package.json, manifest.json and CHANGELOG.md agree`);
