/**
 * 7.1 Languages: the shared i18n helpers, CMS translations, notification variables, and the message catalogues.
 */
import { describe, expect, it } from 'vitest';
import {
  fillMessage,
  pathInLocale,
  pickLocale,
  splitLocalePath,
  splitMessage,
  translateLabelTables,
  labelTexts,
  DEFAULT_TEMPLATES,
  nepaliTemplate,
  render,
  usedVariables,
} from '@yatrahyve/shared';
import { cleanTranslations, inContentLocale, localised, overlay } from '../../src/modules/cms/cms-translations';
import { localiseVars, siteLink, translatable } from '../../src/modules/notifications/notification.service';
import { st } from '../../src/core/i18n';
import { SPECS, check } from '../../../../scripts/i18n/extract';

describe('shared i18n helpers', () => {
  it('picks a supported language, else English', () => {
    expect(pickLocale('ne-NP,en;q=0.8')).toBe('ne');
    expect(pickLocale('fr-FR,de')).toBe('en');
    expect(pickLocale(null, undefined, 'ne')).toBe('ne');
    expect(pickLocale()).toBe('en');
  });

  it('splits and builds language paths', () => {
    expect(splitLocalePath('/ne/help')).toEqual({ locale: 'ne', rest: '/help' });
    expect(splitLocalePath('/ne')).toEqual({ locale: 'ne', rest: '/' });
    expect(splitLocalePath('/help')).toEqual({ locale: 'en', rest: '/help' });
    expect(splitLocalePath('/en/help')).toEqual({ locale: 'en', rest: '/en/help' });
    expect(splitLocalePath('/nepal')).toEqual({ locale: 'en', rest: '/nepal' });
    expect(pathInLocale('/help', 'ne')).toBe('/ne/help');
    expect(pathInLocale('/', 'ne')).toBe('/ne');
    expect(pathInLocale('/help', 'en')).toBe('/help');
  });

  it('fills and splits placeholders', () => {
    expect(fillMessage('{1} → {0}', ['a', 'b'])).toBe('b → a');
    expect(fillMessage('Seat {0} of {2}', ['3'])).toBe('Seat 3 of {2}');
    expect(splitMessage('Hi {0}, see {1}.')).toEqual(['Hi ', 0, ', see ', 1, '.']);
  });

  it('translates label tables in place and skips frozen ones', () => {
    const mod: Record<string, unknown> = {
      STATUS_LABELS: { A: 'Active', B: { label: 'Blocked', tone: 'red' } },
      FROZEN_LABEL: Object.freeze({ X: 'Kept' }),
      NOT_A_TABLE: { A: 'Active' },
    };
    expect(labelTexts(mod).sort()).toEqual(['Active', 'Blocked', 'Kept']);
    translateLabelTables(mod, (m) => `«${m}»`);
    expect(mod.STATUS_LABELS).toEqual({ A: '«Active»', B: { label: '«Blocked»', tone: 'red' } });
    expect(mod.FROZEN_LABEL).toEqual({ X: 'Kept' });
    expect(mod.NOT_A_TABLE).toEqual({ A: 'Active' });
  });
});

describe('API messages', () => {
  it('translates with the catalogue and falls back to English', () => {
    expect(st('ne', 'Invalid input')).not.toBe('Invalid input');
    expect(st('en', 'Invalid input')).toBe('Invalid input');
    expect(st('ne', 'A message nobody translated {0}', 7)).toBe('A message nobody translated 7');
  });
});

describe('CMS translations', () => {
  const base = { heading: 'Welcome', body: '<p>Hello</p>', url: '/flights', items: [{ q: 'Why?', a: 'Because' }, { q: 'How?', a: 'Like this' }], count: 3 };
  const validate = (d: unknown) => {
    const x = d as Record<string, any>;
    return { ...x, body: String(x.body).replace(/<script[\s\S]*?<\/script>/g, '') };
  };

  it('lays text over the English structure, field by field', () => {
    const out = overlay(base, { heading: 'स्वागत', url: '/evil', items: [{ a: 'किनभने' }], count: 9, extra: 'x' }) as typeof base;
    expect(out.heading).toBe('स्वागत');
    expect(out.url).toBe('/evil'); // overlay itself is mechanical; cleanTranslations stores only what the editor sends for text fields
    expect(out.items).toEqual([{ q: 'Why?', a: 'किनभने' }, { q: 'How?', a: 'Like this' }]);
    expect(out.count).toBe(3);
    expect(out).not.toHaveProperty('extra');
  });

  it('stores only translated fields, sanitised, and rejects other languages', () => {
    const t = cleanTranslations({ ne: { title: ' <b>शीर्षक</b> ', data: { heading: 'स्वागत', body: '<p>नमस्ते</p><script>x()</script>', items: [null, { q: 'कसरी?' }] } } }, base, validate);
    expect(t.ne?.title).toBe('bशीर्षक/b');
    expect(t.ne?.data).toEqual({ heading: 'स्वागत', body: '<p>नमस्ते</p>', items: [null, { q: 'कसरी?' }] });
    expect(cleanTranslations({ ne: { data: { heading: '  ' } } }, base, validate)).toEqual({});
    expect(() => cleanTranslations({ fr: { title: 'Bonjour' } }, base, validate)).toThrow();
  });

  it('reads content in the request language with English fallback', async () => {
    const tr = { ne: { title: 'नेपाली', data: { heading: 'स्वागत' } } };
    expect(localised('English', base, tr).title).toBe('English');
    const ne = await inContentLocale('ne', async () => localised('English', base, tr));
    expect(ne.title).toBe('नेपाली');
    expect(ne.data?.heading).toBe('स्वागत');
    expect(ne.data?.body).toBe('<p>Hello</p>');
    const none = await inContentLocale('ne', async () => localised('English', base, {}));
    expect(none.title).toBe('English');
  });
});

describe('notification variables and templates', () => {
  it('translates code-written values and makes site links in the message language', () => {
    const vars = { what: translatable('Funds from {0}', 'AG1'), url: siteLink('/support/T-1'), name: 'Ram' };
    const en = localiseVars(vars, 'en');
    expect(en.what).toBe('Funds from AG1');
    expect(String(en.url)).toMatch(/\/support\/T-1$/);
    expect(String(en.url)).not.toContain('/ne/');
    const ne = localiseVars(vars, 'ne');
    expect(ne.what).not.toBe('Funds from AG1');
    expect(ne.what).toContain('AG1');
    expect(String(ne.url)).toMatch(/\/ne\/support\/T-1$/);
    expect(ne.name).toBe('Ram');
  });

  it('has a Nepali draft for every default template, using no variable the English lacks', () => {
    for (const t of DEFAULT_TEMPLATES) {
      const ne = nepaliTemplate(t);
      expect(ne, `${t.event}:${t.channel}`).toBeTruthy();
      const enVars = new Set([...usedVariables(t.subject ?? ''), ...usedVariables(t.body)]);
      for (const v of [...usedVariables(ne!.subject ?? ''), ...usedVariables(ne!.body)]) expect(enVars, `${t.event}:${t.channel} uses {{${v}}}`).toContain(v);
    }
  });

  it('renders a Nepali email with its own footer and language', () => {
    const t = DEFAULT_TEMPLATES.find((x) => x.channel === 'EMAIL')!;
    const ne = nepaliTemplate(t)!;
    const out = render({ ...t, subject: ne.subject ?? null, body: ne.body }, {}, 'ne');
    expect(out.html).toContain('lang="ne"');
  });
});

describe('message catalogues', () => {
  for (const spec of SPECS) {
    it(`${spec.name}: no translation adds a placeholder or is left unused`, () => {
      for (const r of check(spec)) {
        expect(r.broken, `${spec.name} (${r.locale})`).toEqual([]);
        expect(r.unused, `${spec.name} (${r.locale})`).toEqual([]);
      }
    });
  }
  it('the consumer site and the Business portal are fully translated', () => {
    for (const name of ['web', 'business']) {
      for (const r of check(SPECS.find((s) => s.name === name)!)) expect(r.missing, `${name} (${r.locale})`).toEqual([]);
    }
  });
});
