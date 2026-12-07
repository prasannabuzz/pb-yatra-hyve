#!/usr/bin/env node
/**
 * YatraHyve Design Preview: isolated dev server, build and type check.
 *
 * This folder is deliberately OUTSIDE the npm workspaces (`apps/*`, `packages/*`): no package.json, lockfile,
 * Dockerfile or production app changes. It borrows the Vite toolchain the customer app already installed
 * (apps/web/node_modules) and the React/Tailwind/lucide packages hoisted to the repo root.
 *
 *   node design-preview/serve.mjs            dev server on http://localhost:5177/design-preview
 *   node design-preview/serve.mjs build      static build in design-preview/dist
 *   node design-preview/serve.mjs check      TypeScript check
 */
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const fromWeb = createRequire(resolve(repo, 'apps/web/package.json'));
const load = async (id) => import(pathToFileURL(fromWeb.resolve(id)).href);

const cmd = process.argv[2] ?? 'dev';
const PORT = Number(process.env.DESIGN_PREVIEW_PORT ?? 5177);

if (cmd === 'check') {
  const tsc = createRequire(resolve(repo, 'package.json')).resolve('typescript/bin/tsc');
  const r = spawnSync(process.execPath, [tsc, '-p', resolve(here, 'tsconfig.json')], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const vite = await load('vite');
const react = (await load('@vitejs/plugin-react')).default;
const tailwind = (await load('@tailwindcss/vite')).default;

const config = {
  configFile: false,
  root: here,
  plugins: [react(), tailwind()],
  // No proxy to the YatraHyve API on purpose: the preview never talks to a backend.
  server: { port: PORT, strictPort: true, host: 'localhost' },
  preview: { port: PORT, strictPort: true },
  build: { outDir: resolve(here, 'dist'), emptyOutDir: true },
  appType: 'spa',
};

if (cmd === 'build') {
  await vite.build(config);
} else if (cmd === 'preview') {
  const s = await vite.preview(config);
  s.printUrls();
} else {
  const s = await vite.createServer(config);
  await s.listen();
  s.printUrls();
  console.log(`\n  Design review → http://localhost:${PORT}/design-preview\n`);
}
