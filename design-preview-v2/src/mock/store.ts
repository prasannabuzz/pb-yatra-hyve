/**
 * Demo state for one V2 app. Kept in this tab's sessionStorage under a V2-only key, so edits survive navigation and
 * reloads within the tab and nothing is shared with Preview V1, production, or another tab.
 */
export function demoStore<T>(key: string, seed: () => T) {
  const k = `yh-preview-v2:${key}`;
  let state: T | null = null;
  const load = (): T => {
    if (state) return state;
    try {
      const raw = sessionStorage.getItem(k);
      if (raw) return (state = JSON.parse(raw) as T);
    } catch {
      /* fall through to a fresh seed */
    }
    return (state = seed());
  };
  return {
    get: load,
    save: () => {
      try {
        if (state) sessionStorage.setItem(k, JSON.stringify(state));
      } catch {
        /* storage full or disabled: keep the in-memory copy */
      }
    },
    reset: () => {
      sessionStorage.removeItem(k);
      state = null;
    },
  };
}

/** Stable UUID-shaped ids (the production routes validate UUIDs). */
export const uid = (scope: number, n: number) => `${scope.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
export const H = 3600_000;
export const D = 86_400_000;

/** Seeded pseudo-random numbers: the same demo data on every load. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An illustrated placeholder image as a data URL (no image files, no external requests). */
export function sceneSvg(label: string, a = '#0B5D5B', b = '#6DBDB6', w = 1600, h = 1000) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * 0.78}" cy="${h * 0.26}" r="${h * 0.09}" fill="#FDEBC5" opacity=".85"/><path d="M0 ${h * 0.72} L${w * 0.18} ${h * 0.42} L${w * 0.32} ${h * 0.6} L${w * 0.5} ${h * 0.3} L${w * 0.7} ${h * 0.62} L${w * 0.84} ${h * 0.46} L${w} ${h * 0.66} L${w} ${h} L0 ${h}Z" fill="#052E2D" opacity=".55"/><path d="M${w * 0.44} ${h * 0.36} L${w * 0.5} ${h * 0.3} L${w * 0.56} ${h * 0.37} L${w * 0.52} ${h * 0.35} L${w * 0.49} ${h * 0.38}Z" fill="#fff" opacity=".9"/><text x="${w / 2}" y="${h * 0.9}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="${h * 0.05}" fill="#fff" opacity=".75">${label.replace(/[<&]/g, '')}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
