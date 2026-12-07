#!/usr/bin/env node
/**
 * YatraHyve Design Preview V2: the PRODUCTION apps' own source, running on isolated demo data.
 *
 * Nothing here is a redesign. Each page mounts the real root component of apps/web, apps/admin, apps/cms and
 * apps/business, with that app's real stylesheet. Only the data layer is replaced:
 *
 *  - Customer and Admin already ship a design-preview transport (apps/web/src/demo, apps/admin/src/demo) that
 *    switches on for paths under '/preview/'. The transform below points that same switch at '/preview-v2/' while
 *    this server compiles those two files. The files on disk are not changed.
 *  - CMS and Business have no demo transport, so src/mock installs one at the fetch boundary before the app loads.
 *  - Any other /api request is refused in the browser (src/mock/transport.ts) and again by this server. There is
 *    no proxy to the YatraHyve API.
 *
 * The folder is outside the npm workspaces and borrows the Vite toolchain apps/web already installed.
 *
 *   node design-preview-v2/serve.mjs            dev server → http://localhost:5178/design-preview-v2
 *   node design-preview-v2/serve.mjs build      static build in design-preview-v2/dist
 *   node design-preview-v2/serve.mjs preview    serve the build
 *   node design-preview-v2/serve.mjs check      TypeScript check of the V2 sources
 */
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const fromWeb = createRequire(resolve(repo, 'apps/web/package.json'));
const load = async (id) => import(pathToFileURL(fromWeb.resolve(id)).href);

const cmd = process.argv[2] ?? 'dev';
const PORT = Number(process.env.DESIGN_PREVIEW_V2_PORT ?? 5178);

if (cmd === 'check') {
  const tsc = createRequire(resolve(repo, 'package.json')).resolve('typescript/bin/tsc');
  const r = spawnSync(process.execPath, [tsc, '-p', resolve(here, 'tsconfig.json')], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const vite = await load('vite');
const react = (await load('@vitejs/plugin-react')).default;
const tailwind = (await load('@tailwindcss/vite')).default;

/** Production files whose preview switch is re-pointed at /preview-v2/ (in memory, for this server only). */
const SWITCHES = [
  {
    file: ['apps', 'web', 'src', 'lib', 'mode.ts'].join(sep),
    edits: [["'/preview/customer'", "'/preview-v2/customer'"], ["'/preview/admin'", "'/preview-v2/admin'"], ["startsWith('/preview/')", "startsWith('/preview-v2/')"]],
  },
  { file: ['apps', 'admin', 'src', 'api.ts'].join(sep), edits: [["startsWith('/preview/')", "startsWith('/preview-v2/')"]] },
];

function previewSwitch() {
  return {
    name: 'yatrahyve-preview-v2-switch',
    enforce: 'pre',
    transform(code, id) {
      const s = SWITCHES.find((x) => id.split('?')[0].endsWith(x.file));
      if (!s) return null;
      let out = code;
      for (const [from, to] of s.edits) {
        if (!out.includes(from)) throw new Error(`Preview V2: expected ${from} in ${s.file}. Production changed; update serve.mjs.`);
        out = out.split(from).join(to);
      }
      return { code: out, map: null };
    },
  };
}

/**
 * Demo bridges. Production's api modules load their demo transport with a dynamic import:
 *   apps/web/src/lib/api.ts   → import('../demo/customer-mock')
 *   apps/admin/src/api.ts     → import('./demo/admin-mock')
 * For those two importers only, V2 resolves the import to its bridge (src/mock/customer-bridge.ts,
 * src/mock/admin-bridge.ts). Each bridge answers the requests production's demo has no data for and passes every
 * other request to the production module unchanged. Other importers, and production builds, get the real module.
 */
const BRIDGES = [
  [['apps', 'web', 'src', 'lib', 'api.ts'].join(sep), '../demo/customer-mock', 'src/mock/customer-bridge.ts'],
  [['apps', 'admin', 'src', 'api.ts'].join(sep), './demo/admin-mock', 'src/mock/admin-bridge.ts'],
];
function demoBridges() {
  return {
    name: 'yatrahyve-preview-v2-demo-bridges',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer) return null;
      const file = importer.split('?')[0];
      const hit = BRIDGES.find(([api, spec]) => source === spec && file.endsWith(api));
      return hit ? resolve(here, hit[2]) : null;
    },
  };
}

/** Pages: each app is its own HTML document, so each loads only its own production stylesheet. */
const PAGES = [
  [/^\/design-preview-v2(\/|$)/, '/hub.html'],
  [/^\/preview-v2\/customer(\/|$)/, '/customer.html'],
  [/^\/preview-v2\/admin(\/|$)/, '/admin.html'],
  [/^\/preview-v2\/cms(\/|$)/, '/cms.html'],
  [/^\/preview-v2\/business(\/|$)/, '/business.html'],
];

function routing() {
  const mw = (req, res, next) => {
    const url = req.url ?? '/';
    const path = url.split('?')[0];
    if (path === '/' || path === '/index.html') {
      res.statusCode = 302;
      res.setHeader('Location', '/design-preview-v2');
      return res.end();
    }
    // Belt and braces: the browser transport answers every /api call; if one ever gets here it is refused.
    if (path.startsWith('/api/')) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(`<!doctype html><meta charset="utf-8"><title>Demo</title><body style="font:15px system-ui;padding:40px;max-width:560px;margin:auto;color:#121A24"><p style="display:inline-block;padding:2px 8px;border-radius:99px;background:#FDEBC5;color:#9A5F05;font:700 11px system-ui;letter-spacing:.08em">DESIGN PREVIEW V2 – DEMO DATA</p><h1 style="font-size:20px">This file would come from the YatraHyve API</h1><p>The design preview never contacts the API, so documents such as e-tickets, invoices and statements are not generated here.</p><p style="color:#6B7784;font-size:13px">${path.replace(/[<>&"]/g, '')}</p></body>`);
    }
    if (/\.\w+$/.test(path) && !path.endsWith('.html')) return next();
    const page = PAGES.find(([re]) => re.test(path));
    if (page) req.url = page[1] + (url.includes('?') ? url.slice(url.indexOf('?')) : '');
    next();
  };
  return {
    name: 'yatrahyve-preview-v2-routing',
    configureServer(s) { s.middlewares.use(mw); },
    configurePreviewServer(s) { s.middlewares.use(mw); },
  };
}

const config = {
  configFile: false,
  root: here,
  plugins: [previewSwitch(), demoBridges(), routing(), react(), tailwind()],
  define: {
    // The production preview switches are compiled in (they are always on in `vite dev`).
    'import.meta.env.VITE_DESIGN_PREVIEW': JSON.stringify('true'),
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'react-router-dom'],
    alias: { '@web': resolve(repo, 'apps/web/src'), '@admin': resolve(repo, 'apps/admin/src'), '@cms': resolve(repo, 'apps/cms/src'), '@business': resolve(repo, 'apps/business/src') },
  },
  server: { port: PORT, strictPort: true, host: 'localhost', fs: { allow: [repo] } },
  preview: { port: PORT, strictPort: true },
  appType: 'mpa',
  publicDir: resolve(repo, 'apps/web/public'),
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    rollupOptions: { input: Object.fromEntries(['hub', 'customer', 'admin', 'cms', 'business'].map((p) => [p, resolve(here, `${p}.html`)])) },
  },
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
  console.log(`\n  Design Preview V2 → http://localhost:${PORT}/design-preview-v2\n`);
}
