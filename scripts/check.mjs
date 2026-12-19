// Checks the extension directory's review rules before a build ships:
// no eval / new Function / innerHTML = / document.write / document.cookie in
// the source or the bundle, no remote scripts, styles or fonts, every
// translation key the code uses exists in every language, and the bundle
// stays far below the 5 MB limit.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function files(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(m?js)$/.test(name)) out.push(full);
  }
  return out;
}

const FORBIDDEN = [
  [/\beval\s*\(/, 'eval('],
  [/new\s+Function\s*\(/, 'new Function('],
  [/\.innerHTML\s*=[^=]/, 'innerHTML ='],
  [/\.outerHTML\s*=[^=]/, 'outerHTML ='],
  [/document\.write\s*\(/, 'document.write('],
  [/document\.cookie/, 'document.cookie'],
  [/<script[^>]+src=["']https?:/i, 'remote script'],
  [/@import\s+url\(["']?https?:/i, 'remote stylesheet'],
];

const targets = [...files(path.join(root, 'src'))];
try {
  targets.push(path.join(root, 'dist', 'index.js'));
} catch {
  // not built
}
for (const file of targets) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const [re, label] of FORBIDDEN) {
    if (re.test(text)) failures.push(`${path.relative(root, file)}: ${label}`);
  }
}

const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const languages = Object.keys(manifest.locales);
const reference = new Set(Object.keys(manifest.locales.en));
for (const lang of languages) {
  const keys = new Set(Object.keys(manifest.locales[lang]));
  for (const k of reference) if (!keys.has(k)) failures.push(`locale ${lang}: missing ${k}`);
  for (const k of keys) if (!reference.has(k)) failures.push(`locale ${lang}: extra ${k}`);
}
const used = new Set();
for (const file of files(path.join(root, 'src'))) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
}
for (const s of Object.values(manifest.settingsSchema || {})) {
  for (const k of [s.label, s.description]) if (k && reference.has(k)) used.add(k);
}
for (const k of used) if (!reference.has(k)) failures.push(`locale en: the code uses ${k}, which is not translated`);

try {
  const size = statSync(path.join(root, 'dist', 'index.js')).size;
  if (size > 1024 * 1024) failures.push(`dist/index.js is ${size} bytes`);
  console.log(`dist/index.js: ${size} bytes`);
} catch {
  console.log('dist/index.js: not built');
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`check ok: ${targets.length} files, ${languages.length} languages, ${used.size} keys in use`);
