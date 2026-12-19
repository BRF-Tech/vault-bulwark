import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const stub = (name) => fileURLToPath(new URL(`./test/stubs/${name}`, import.meta.url));

// React and @plugin-host come from the webmail at run time; the tests only
// need something to import.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@plugin-host\/ui$/, replacement: stub('ui.mjs') },
      { find: /^@plugin-host$/, replacement: stub('plugin-host.mjs') },
      { find: /^react$/, replacement: stub('react.mjs') },
    ],
  },
  test: {
    include: ['test/**/*.test.mjs'],
  },
});
