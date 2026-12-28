import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

// Use the same React page and lazy experiences without a server runtime.
// Relative URLs also work when the site is served from a fork's project path.
const root = resolve(import.meta.dirname, '..');
const outDir = resolve(root, 'out');
await build({
  configFile: false,
  root: resolve(root, 'static-site'),
  base: './',
  publicDir: resolve(root, 'public'),
  resolve: { alias: { '@': root } },
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true,
    license: { fileName: 'third-party-licenses.md' },
  },
});

cpSync(resolve(root, 'LICENSE'), resolve(outDir, 'LICENSE.txt'));
for (const font of ['geist', 'geist-mono']) {
  cpSync(
    resolve(root, 'node_modules/@fontsource-variable', font, 'LICENSE'),
    resolve(outDir, font + '-LICENSE.txt'),
  );
}
