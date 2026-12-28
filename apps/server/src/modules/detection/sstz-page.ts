import { licenceDate } from './sstz-date.js';
import type { RegisteredPerson } from './schema.js';
import { REGISTER_PAGE_SIZE, type RegisterAnswer } from './register.js';

/**
 * Reading the register's HTML (checked on 2026-12-28, #1658). Only text is taken out of it; no HTML goes any further
 * (DET-003 item 7). The page is read as a run of tags, so extra wrappers around the known parts do not matter.
 */

type Token = { tag: string; classes: string[]; attrs: string } | { close: string } | { text: string };

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec !== undefined ? Number(dec) : Number.parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const attribute = (attrs: string, name: string) => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return found ? decodeEntities(found[1] ?? found[2] ?? found[3] ?? '') : null;
};

/** Removes everything from `open` to `close`; an `open` without its `close` hides the rest, as in a browser. */
function without(html: string, open: string, close: string): string {
  // Only A to Z: lowering other letters can change the length and with it every position.
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  let kept = '';
  let at = 0;
  for (;;) {
    const from = lower.indexOf(open, at);
    if (from === -1) return kept + html.slice(at);
    kept += html.slice(at, from);
    const to = lower.indexOf(close, from + open.length);
    if (to === -1) return kept;
    at = to + close.length;
  }
}

/** Where the tag that starts at `from` ends: the next `>` outside quotes, or -1. */
function tagEnd(html: string, from: number): number {
  let quote = '';
  for (let at = from; at < html.length; at += 1) {
    const char = html[at]!;
    if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return at;
  }
  return -1;
}

/** The tags and texts in order, read once from start to end, so a broken page cannot make this slow. */
function tokens(html: string): Token[] {
  const visible = without(without(without(html, '<!--', '-->'), '<script', '</script>'), '<style', '</style>');
  const found: Token[] = [];
  let at = 0;
  while (at < visible.length) {
    const open = visible.indexOf('<', at);
    if (open !== at) found.push({ text: decodeEntities(visible.slice(at, open === -1 ? undefined : open)) });
    if (open === -1) break;
    const name = /^<(\/?)([a-z][a-z0-9]*)/i.exec(visible.slice(open, open + 40));
    const end = name ? tagEnd(visible, open + name[0].length) : open;
    if (end === -1) break; // a tag that never ends: nothing after it can be trusted
    at = end + 1;
    if (!name) {
      found.push({ text: '<' });
      continue;
    }
    const tag = name[2]!.toLowerCase();
    const attrs = visible.slice(open + name[0].length, end);
    if (name[1]) found.push({ close: tag });
    else found.push({ tag, classes: (attribute(attrs, 'class') ?? '').split(/\s+/).filter(Boolean), attrs });
  }
  return found;
}

const clean = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

interface Card {
  name: string;
  /** The value of each labelled block, by its label in lower case. */
  values: Map<string, string>;
}

interface Page {
  /** The number beside the heading; null when there is none or it is not a number. */
  total: number | null;
  cards: Card[];
}

function readPage(html: string): Page {
  const page: Page = { total: null, cards: [] };
  let card: Card | null = null;
  let spans: string[] | null = null; // the texts of the block being read: the first is its label, the last its value
  let into: 'name' | 'total' | 'span' | null = null;
  let inHeading = false;
  let text = '';
  const endBlock = () => {
    if (card && spans && spans.length >= 2) card.values.set(clean(spans[0]!).toLowerCase().replace(/:$/, ''), clean(spans.at(-1)!));
    spans = null;
  };
  let closes = '';
  const start = (what: typeof into, tag: string) => {
    into = what;
    closes = tag;
    text = '';
  };
  for (const token of tokens(html)) {
    if ('text' in token) {
      if (into) text += token.text;
    } else if ('close' in token) {
      if (token.close === 'h3') inHeading = false;
      if (into === null || token.close !== closes) continue;
      if (into === 'name') card!.name = clean(text);
      else if (into === 'span') spans?.push(text);
      else {
        const digits = text.replace(/[\s.]/gu, '');
        page.total = /^\d{1,6}$/.test(digits) ? Number(digits) : null;
      }
      into = null;
    } else if (token.classes.includes('plrs-card')) {
      endBlock();
      card = { name: '', values: new Map() };
      page.cards.push(card);
    } else if (spans && token.tag === 'span') {
      start('span', 'span');
    } else if (card && token.classes.some((c) => c.startsWith('plrs-card__'))) {
      endBlock();
      spans = [];
    } else if (token.tag === 'h3') {
      inHeading = true;
    } else if (inHeading && page.total === null && token.classes.includes('badge')) {
      start('total', token.tag);
    } else if (card && token.tag === 'h2') {
      endBlock();
      start('name', 'h2');
    }
  }
  endBlock();
  return page;
}

const NUMBER = 'reg. číslo';
const BIRTH_YEAR = 'rok narodenia';
const LICENCE = 'licencia do';
const CLUB = 'aktuálny oddiel - klub';

/** An answer without anybody is far shorter than this; one card alone is about 1,500 characters. */
const EMPTY_MAX_LENGTH = 2000;
/** Any trace of a person or a list: an answer that has one but cannot be read is a changed page, never "nobody". */
const LIST_TRACES = /plrs-|<h2|badge|\/hraci\/\d|reg\.\s*(?:č|&#?\w+;)|narodenia|licencia/i;

/** From this many people on, a label that nobody has means that it was renamed, not that they all lack the value. */
const ENOUGH_CARDS = 5;

/**
 * The people of one answer, or null when it is not in the register's usual shape (DET-005 item 2). The same person listed
 * twice is kept once, with the later licence. A missing club, birth year or licence date is null; an unreadable date
 * never stops the rest (DET-004 item 6).
 */
export function parseSstzList(html: string): RegisterAnswer | null {
  const { total, cards } = readPage(html);
  if (cards.length === 0) {
    const nobody = total === 0 || (total === null && html.trim().length <= EMPTY_MAX_LENGTH && !LIST_TRACES.test(html));
    return nobody ? { foundCount: 0, listedCount: 0, people: [] } : null;
  }
  // Up to a full page everybody is listed: fewer, or more, means that we do not understand the page.
  if (total === null || (total <= REGISTER_PAGE_SIZE && cards.length !== total)) return null;
  if (cards.length >= ENOUGH_CARDS && [BIRTH_YEAR, LICENCE].some((label) => !cards.some((c) => c.values.has(label)))) return null;

  const people = new Map<string, RegisteredPerson>();
  for (const { name, values } of cards) {
    const number = values.get(NUMBER) ?? '';
    if (name === '' || !/^\d{1,10}$/.test(number)) return null;
    const year = values.get(BIRTH_YEAR) ?? '';
    const person: RegisteredPerson = {
      number,
      name,
      birthYear: /^(?:19|20)\d{2}$/.test(year) ? Number(year) : null,
      club: values.get(CLUB) || null,
      licenceUntil: licenceDate(values.get(LICENCE) ?? ''),
    };
    const known = people.get(number);
    if (!known || (person.licenceUntil ?? '') > (known.licenceUntil ?? '')) people.set(number, person);
  }
  return { foundCount: total, listedCount: cards.length, people: [...people.values()] };
}

/** The token in the page's head, which the register's own page sends with a search; null when there is none. */
export function sstzToken(html: string): string | null {
  for (const token of tokens(html)) {
    if ('tag' in token && token.tag === 'meta' && attribute(token.attrs, 'name') === 'csrf-token') return attribute(token.attrs, 'content') || null;
  }
  return null;
}
