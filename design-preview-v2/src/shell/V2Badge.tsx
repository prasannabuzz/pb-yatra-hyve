import { useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';

export type V2App = 'customer' | 'admin' | 'cms' | 'business';
export const V2_APPS: { key: V2App; name: string; base: string; dot: string }[] = [
  { key: 'customer', name: 'Customer', base: '/preview-v2/customer', dot: '#F4B43C' },
  { key: 'admin', name: 'Admin', base: '/preview-v2/admin', dot: '#3AA29A' },
  { key: 'cms', name: 'CMS', base: '/preview-v2/cms', dot: '#8C86E5' },
  { key: 'business', name: 'Business', base: '/preview-v2/business', dot: '#6DBDB6' },
];

const inFrame = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/**
 * The only V2 element drawn over a production app: a floating label in the bottom-left corner. It is styled inline
 * and mounted in its own root, so it adds nothing to the app's layout, stylesheet or React tree.
 */
export type V2Extra = { label: string; href: string };
function Badge({ current, extra = [] }: { current: V2App; extra?: V2Extra[] }) {
  const [open, setOpen] = useState(false);
  const pill: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px 7px 10px', borderRadius: 999, background: '#0B1117', color: '#fff', font: '700 11px/1 "Plus Jakarta Sans", system-ui, sans-serif', letterSpacing: '0.06em', boxShadow: '0 6px 24px rgba(0,0,0,.28)', border: '1px solid rgba(255,255,255,.12)', cursor: 'pointer' };
  const link = (active: boolean): CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10, color: active ? '#fff' : 'rgba(255,255,255,.7)', background: active ? 'rgba(255,255,255,.1)' : 'transparent', textDecoration: 'none', font: '600 13px "Plus Jakarta Sans", system-ui, sans-serif' });
  return (
    <div style={{ position: 'fixed', left: 12, bottom: 12, zIndex: 2147483000 }} data-preview-v2-badge>
      {open && (
        <div role="menu" style={{ marginBottom: 8, width: 230, padding: 6, borderRadius: 14, background: '#0B1117', border: '1px solid rgba(255,255,255,.12)', boxShadow: '0 12px 40px rgba(0,0,0,.35)' }}>
          <p style={{ margin: '6px 10px 8px', color: 'rgba(255,255,255,.5)', font: '600 11px "Plus Jakarta Sans", system-ui, sans-serif' }}>Production UI · demo data · no live API</p>
          {V2_APPS.map((a) => (
            <a key={a.key} href={a.base} role="menuitem" style={link(a.key === current)}>
              <span style={{ width: 7, height: 7, borderRadius: 99, background: a.dot }} />
              {a.name}
            </a>
          ))}
          {extra.length > 0 && <div style={{ height: 1, margin: '6px 4px', background: 'rgba(255,255,255,.1)' }} />}
          {extra.map((x) => (
            <a key={x.href} href={x.href} role="menuitem" style={link(false)}>
              {x.label}
            </a>
          ))}
          <div style={{ height: 1, margin: '6px 4px', background: 'rgba(255,255,255,.1)' }} />
          <a href="/design-preview-v2" role="menuitem" style={link(false)}>← Preview V2 home</a>
        </div>
      )}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Design preview V2: switch application" style={pill}>
        <span style={{ width: 8, height: 8, borderRadius: 99, background: '#F4B43C', boxShadow: '0 0 0 3px rgba(244,180,60,.25)' }} />
        DESIGN PREVIEW V2 – DEMO DATA
        <span style={{ opacity: 0.6, fontWeight: 600 }}>{open ? '▾' : '▴'}</span>
      </button>
    </div>
  );
}

export function mountV2Badge(current: V2App, extra: V2Extra[] = []) {
  if (inFrame()) return;
  const host = document.createElement('div');
  document.body.appendChild(host);
  createRoot(host).render(<Badge current={current} extra={extra} />);
}
