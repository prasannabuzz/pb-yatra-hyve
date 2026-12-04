import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const API = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

/**
 * SEO (4.4): what nginx's SSI does in production, for the dev server. The page's head tags come from the API's
 * /api/cms/head; without an API (demo mode) the default block in index.html stays.
 */
function seoHead(): Plugin {
  const include = /<!--# include virtual="\/_seo_head\?path=\$request_uri" stub="seo_default" -->/;
  const block = /<!--# block name="seo_default" -->([\s\S]*?)<!--# endblock -->/;
  return {
    name: 'yatrahyve-seo-head',
    apply: 'serve',
    async transformIndexHtml(html, ctx) {
      let tags: string | null = null;
      try {
        const r = await fetch(`${API}/api/cms/head?path=${encodeURIComponent(ctx.originalUrl ?? ctx.path)}`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) tags = await r.text();
      } catch {
        // No API: keep the defaults.
      }
      return html.replace(block, (_, defaults: string) => (tags ? '' : defaults)).replace(include, tags ?? '');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), seoHead()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API, changeOrigin: false },
      // Generated from published CMS content (4.4: robots.txt is managed in the CMS too).
      '/sitemap.xml': { target: API, rewrite: () => '/api/cms/sitemap.xml' },
      '/robots.txt': { target: API, rewrite: () => '/api/cms/robots.txt' },
    },
  },
});
