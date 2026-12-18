import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  openRoute,
  routeTreeCoverage,
  sizeName,
  startSweepStack,
  SWEEP_ROUTES,
  type SweepStack,
} from './route-sweep';

// #162, I18N-001 items 1 and 4: on every route, at phone and TV size, the screen shows Slovak only. No English UI text,
// no raw i18n key (`namespace.key`, `ns:key`, an error code), and no button, link or input without a name. Real server,
// real Postgres, synthetic seed (route-sweep.ts).

/**
 * Real defects this check found, by route path: marked `test.fail()` so CI stays green while the defect stays visible;
 * the test turns red once the defect is fixed (remove the entry then). Each names the issue to file.
 */
const KNOWN_DEFECTS: Record<string, string> = {
  // Finding F1 (issue to be filed, see the PR's Questions): the font test page is all English ("Verifying self-hosted
  // Geist and Geist Mono fonts with Slovak diacritics…", "Light", "Normal / Regular") and is a public route.
  '/fonts-test': 'F1: /fonts-test is an English developer page on a public route',
  // Finding F2 (issue to be filed): the PIN screen shows the prototype's mock event name "RIVERSIDE OPEN"
  // (locales/sk/referee.json pin.event_prefix) instead of a Slovak label or the tournament's name.
  '/referee/pin': 'F2: /referee/pin shows "RIVERSIDE OPEN"',
  // Finding F3 (issue to be filed): the scoring screen's timeout button reads "Time-out"; the glossary
  // (docs/05-slovak.md) says "oddychový čas".
  '/referee/match/$id': 'F3: the scoring screen says "Time-out"',
  // Finding F4 (issue to be filed): each audit row shows the raw kind code (`match.start`, `division.lock_groups`) in a
  // <code> next to its Slovak label, and a referee's "who" starts with the English "referee:".
  '/admin/audit': 'F4: /admin/audit shows raw kind codes and "referee:"',
};

/**
 * Common English UI words. A word on screen that is one of these is English UI text. Words that are also Slovak words
 * ("list", "menu", "export", "status", "admin", "log", "reset") or that Slovak table tennis uses as is ("set",
 * "start", "e-mail", "PIN", "OK") are not in the list.
 */
const ENGLISH_WORDS = new Set(
  `about account add again all and are back bracket cancel change clear click close confirm continue create current
  delete details division divisions done download edit enter error failed false finish forgot from groups have help
  here home invalid join loading login logout match matches missing name new next not now null open page password
  player players please previous print queue ready referee register registration remove results retry save score
  search select send settings sign standings submit success table tables the this time true try undefined undo update
  upload username verify waiting welcome with yes you your`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * Real words on screen that are not Slovak, or English words that are a deliberate part of the Slovak UI, each with
 * the reason it is allowed. Matched case-insensitively against single words.
 */
const ALLOWED_WORDS: Record<string, string> = {
  tv: 'the venue screen mode is called "TV" in the Slovak copy (docs/05-slovak.md, DSH-007)',
  rally: 'the app name "Rally — Slovenský pohár" (PLT-012 item 4)',
  live: 'the "LIVE" badge of a match in play is the v0 copy kept by the port (ADR 0012)',
  geist: 'the self-hosted font family named on the font test page (I18N-004)',
  mono: 'part of the font name "Geist Mono" on the font test page (I18N-004)',
};

/** Every key path of the Slovak files, as `ns:path` and `path` (plural suffixes dropped). */
function slovakKeys(): Set<string> {
  const dir = resolve(__dirname, '../apps/web/src/locales/sk');
  const keys = new Set<string>();
  const walk = (ns: string, node: unknown, path: string[]) => {
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(ns, v, [...path, k]);
      return;
    }
    const key = path.join('.').replace(/_(zero|one|two|few|many|other)$/, '');
    keys.add(key);
    keys.add(`${ns}:${key}`);
  };
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    walk(file.replace(/\.json$/, ''), JSON.parse(readFileSync(resolve(dir, file), 'utf8')), []);
  }
  return keys;
}
const KEYS = slovakKeys();

interface ScreenText {
  /** Visible text of every text node, and the title of the page. */
  texts: string[];
  /** Placeholders, aria-labels, titles and alt texts of visible elements. */
  attributes: string[];
  /** Visible buttons, links and inputs that have no accessible name. */
  unnamed: string[];
}

/** Reads the screen's visible text and the names of its controls. */
async function readScreen(page: Page): Promise<ScreenText> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      return el.getClientRects().length > 0;
    };
    const texts: string[] = [document.title];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.replace(/\s+/g, ' ').trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest('script, style, noscript, template')) continue;
      if (visible(parent)) texts.push(text);
    }
    const attributes: string[] = [];
    for (const el of Array.from(
      document.body.querySelectorAll('[placeholder], [aria-label], [title], img[alt]'),
    )) {
      if (!visible(el)) continue;
      for (const name of ['placeholder', 'aria-label', 'title', 'alt']) {
        const value = el.getAttribute(name)?.trim();
        if (value) attributes.push(value);
      }
    }
    const labelOf = (el: Element): string => {
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      const ids = el.getAttribute('aria-labelledby');
      if (ids) {
        const text = ids
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
          .trim();
        if (text) return text;
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      ) {
        const fromLabels = Array.from(el.labels ?? [])
          .map((l) => l.textContent ?? '')
          .join(' ')
          .trim();
        if (fromLabels) return fromLabels;
        if (
          el instanceof HTMLInputElement &&
          ['submit', 'button', 'reset'].includes(el.type) &&
          el.value.trim()
        )
          return el.value.trim();
        const placeholder = el.getAttribute('placeholder')?.trim();
        if (placeholder) return placeholder;
      } else {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text) return text;
        const alt = Array.from(el.querySelectorAll('img[alt]'))
          .map((img) => img.getAttribute('alt') ?? '')
          .join(' ')
          .trim();
        if (alt) return alt;
      }
      return el.getAttribute('title')?.trim() ?? '';
    };
    const unnamed: string[] = [];
    const controls = document.body.querySelectorAll(
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]',
    );
    for (const el of Array.from(controls)) {
      if (
        !visible(el) &&
        !(el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type))
      )
        continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (!labelOf(el)) unnamed.push(el.outerHTML.replace(/\s+/g, ' ').slice(0, 160));
    }
    return { texts, attributes, unnamed };
  });
}

/** English words found in the text, outside the allow-list, with the string they stood in. */
function englishIn(strings: string[]): string[] {
  const found: string[] = [];
  for (const s of strings) {
    // Words are runs of letters, Slovak ones included, so "Stôl" is one word and never "st" and "l".
    const words = s.toLowerCase().match(/\p{L}+/gu) ?? [];
    const english = words.filter((w) => ENGLISH_WORDS.has(w) && !(w in ALLOWED_WORDS));
    if (english.length) found.push(`"${s.slice(0, 80)}" (${[...new Set(english)].join(', ')})`);
  }
  return [...new Set(found)];
}

/** Strings that are a raw i18n key: one of the Slovak keys, a dotted or `ns:` identifier, or a SCREAMING_SNAKE code. */
function rawKeysIn(strings: string[]): string[] {
  const found = strings.filter(
    (s) =>
      KEYS.has(s) ||
      // A web address shown as link text ("skstvo.sk", the registration form's deletion link) is not a key.
      (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.(sk|cz|eu|com|org|net|test)$/.test(s) &&
        (/^[a-z][\w-]*:[a-zA-Z][\w.]*$/.test(s) ||
          /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9_]+)+$/.test(s) ||
          /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(s))),
  );
  return [...new Set(found)];
}

test('I18N-001 AC1: the sweep names every route of the router tree, or skips it with a reason', () => {
  expect(routeTreeCoverage()).toEqual({ missing: [], twice: [], stale: [] });
});

test('I18N-001 AC1: the English word list catches English and lets Slovak and the allow-list through', () => {
  expect(englishIn(['Save', 'Loading…', 'Sign in'])).toHaveLength(3);
  expect(
    englishIn(['Uložiť', 'Načítava sa…', 'Prihlásiť sa', 'TV', 'Set 1', 'Rally — Slovenský pohár']),
  ).toEqual([]);
  expect(
    rawKeysIn([
      'common:app.title',
      'app.title',
      'actions.back',
      'MATCH_ALREADY_LIVE',
      'Stôl 1',
      'Bratislava',
      'skstvo.sk',
    ]),
  ).toEqual(['common:app.title', 'app.title', 'actions.back', 'MATCH_ALREADY_LIVE']);
});

test.describe('I18N-001 AC1, AC4: every screen is in Slovak', () => {
  test.describe.configure({ mode: 'default' });
  let stack: SweepStack | null = null;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  for (const route of SWEEP_ROUTES) {
    test(`I18N-001 AC1, AC4: ${route.path} (${route.audience}) shows no English, no raw key and no empty label`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000);
      if (KNOWN_DEFECTS[route.path]) test.fail(true, KNOWN_DEFECTS[route.path]);
      await openRoute(page, route, stack!.fixture);
      const screen = await readScreen(page);
      const where = `${route.path} at ${sizeName(testInfo.project.name)}`;
      expect(screen.texts.length, `${where}: the screen has text`).toBeGreaterThan(1);
      const all = [...screen.texts, ...screen.attributes];
      expect(
        { english: englishIn(all), rawKeys: rawKeysIn(all), unnamedControls: screen.unnamed },
        where,
      ).toEqual({ english: [], rawKeys: [], unnamedControls: [] });
    });
  }
});
