// Builds the plugin the way the Bulwark extension directory expects it:
// one CommonJS bundle at dist/index.js (the host evaluates it with
// `new Function(module, exports, require)` and provides React and
// @plugin-host itself), with manifest.json and media/ copied beside it.
//
// The output is not minified: the directory reviews readable code.

import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/index.js')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  jsx: 'automatic',
  minify: false,
  legalComments: 'none',
  outfile: path.join(dist, 'index.js'),
  external: [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    '@plugin-host',
    '@plugin-host/ui',
  ],
});

cpSync(path.join(root, 'manifest.json'), path.join(dist, 'manifest.json'));
cpSync(path.join(root, 'media'), path.join(dist, 'media'), { recursive: true });
console.log('built dist/index.js');
