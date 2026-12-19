import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from './check-i18n-keys.mjs';

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A throwaway `src/` with `locales/sk/<ns>.json` files, source files and an allow list. */
function fixture({ locales, sources, allow = [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-keys-'));
  dirs.push(root);
  const srcDir = path.join(root, 'src');
  const locDir = path.join(srcDir, 'locales/sk');
  fs.mkdirSync(locDir, { recursive: true });
  for (const [ns, content] of Object.entries(locales)) fs.writeFileSync(path.join(locDir, `${ns}.json`), JSON.stringify(content));
  for (const [file, code] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(srcDir, file)), { recursive: true });
    fs.writeFileSync(path.join(srcDir, file), code);
  }
  const allowPath = path.join(root, 'allow.json');
  fs.writeFileSync(allowPath, JSON.stringify(allow));
  return main({ srcDir, locDir, allowPath });
}

describe('check-i18n-keys', () => {
  it('I18N-001 AC2: fails and names a key the code uses that the Slovak files lack', () => {
    const r = fixture({ locales: { referee: { title: 'Rozhodca' } }, sources: { 'a.tsx': "t('title'); t('missing_key');" } });
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toContain('a.tsx: missing_key');
  });

  it('#950: fails and names a Slovak key that no source file uses', () => {
    const r = fixture({
      locales: { referee: { title: 'Rozhodca', reason_label: 'DÔVOD OPRAVY' } },
      sources: { 'a.tsx': "t('title');" },
    });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('  - referee:reason_label');
    expect(r.errors.join('\n')).not.toContain('referee:title');
  });

  it('#950: a key used only by a test file still counts as unused', () => {
    const r = fixture({
      locales: { referee: { title: 'Rozhodca', open_hint: 'Ťukni' } },
      sources: { 'a.tsx': "t('title');", 'a.test.tsx': "t('open_hint');" },
    });
    expect(r.errors).toContain('  - referee:open_hint');
  });

  it('#950: counts plurals, namespaced keys, template keys and prefix literals as used', () => {
    const r = fixture({
      locales: {
        common: { terms: { match_count_one: '{{count}} zápas', match_count_few: '{{count}} zápasy' } },
        players: { status: { pending: 'Čaká', confirmed: 'Potvrdený' }, back: 'Späť' },
        admin: { setup: { pin: { title: 'PIN', save: 'Uložiť' } } },
      },
      sources: {
        'a.tsx': [
          "t('terms.match_count', { count });",
          't(`status.${player.status}`);',
          "i18n.t('players:back');",
          "const copy = 'setup.pin'; t(`${copy}.title`); t(`${copy}.save`);",
        ].join('\n'),
      },
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('#950: a bare key counts only in a file that reads its namespace', () => {
    const r = fixture({
      locales: { admin: { title: 'Správa' }, referee: { title: 'Rozhodca', status: { open: 'Otvorený' } } },
      sources: { 'a.tsx': "const { t } = useTranslation('admin'); t('title'); t(`status.${s}`);" },
    });
    expect(r.errors.slice(1)).toEqual(['  - referee:title', '  - referee:status.open']);
  });

  it('#950: a helper that names no namespace, and a namespaced literal, count anywhere', () => {
    const r = fixture({
      locales: { admin: { title: 'Správa' }, referee: { title: 'Rozhodca' } },
      sources: { 'model.ts': "export const label = (t) => t('title');", 'b.tsx': "i18n.t('referee:title');" },
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('#950: an apostrophe in a comment does not hide a key literal', () => {
    const r = fixture({
      locales: { referee: { title: 'Rozhodca' } },
      sources: { 'a.tsx': "useTranslation('referee');\n// don't touch\nt('title'); // it's fine\n/* a 'b */" },
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('#950: an allow-list pattern covers keys built at run time', () => {
    const r = fixture({
      locales: { errors: { INVALID_PIN: 'Nesprávny PIN', FORBIDDEN: 'Zakázané' } },
      sources: { 'a.tsx': 'translateErrorCode(code);' },
      allow: [{ key: 'errors:*', why: 'server error codes' }],
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('#950: the real Slovak files have no missing and no unused key', () => {
    const r = main();
    expect(r.errors).toEqual([]);
  });
});
