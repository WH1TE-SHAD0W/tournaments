import { licenceDate } from './sstz-date.js';
import type { RegisteredPerson } from './schema.js';
import { REGISTER_PAGE_SIZE, type RegisterAnswer } from './register.js';

/**
 * Reading the register's HTML (checked on 2026-12-28, #1658). Only text is taken out of it; no HTML goes any further
 * (DET-003 item 7). The page is read as a tree of elements, so extra wrappers around the known parts do not matter, and what
 * stands after a card is never taken for a part of it.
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

/** Longer than any text we read. The limit comes before `normalize`, which is very slow on a long run of accents. */
const MAX_TEXT = 2000;
/** One line of text. Control characters and halves of a character go too: Postgres refuses them in `jsonb`. */
const clean = (text: string) =>
  text.replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ').trim().slice(0, MAX_TEXT).replace(/\p{Cs}/gu, '').normalize('NFC');
/** No name of a person or a club is longer. */
const MAX_NAME = 200;

interface Element {
  tag: string;
  classes: string[];
  parent: Element | null;
  children: Array<Element | string>;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** Tags that do not separate words; every other one does, so `Vlček<br>Ján` is two words. */
const INLINE_TAGS = new Set(['a', 'b', 'em', 'font', 'i', 'mark', 'small', 'span', 'strong', 'u']);
/** Deeper than any real page; it keeps the walks below short. */
const MAX_DEPTH = 200;

/** The page as a tree, or null when it is nested too deeply to be the register's. A closing tag ends what is open inside it. */
function readTree(html: string): Element | null {
  const root: Element = { tag: '', classes: [], parent: null, children: [] };
  let open = root;
  let depth = 0;
  for (const token of tokens(html)) {
    if ('text' in token) open.children.push(token.text);
    else if ('close' in token) {
      let match: Element | null = open;
      let levels = 1;
      while (match && match.tag !== token.close) {
        match = match.parent;
        levels += 1;
      }
      if (!match?.parent) continue; // closes nothing that is open
      open = match.parent;
      depth -= levels;
    } else {
      const element: Element = { tag: token.tag, classes: token.classes, parent: open, children: [] };
      open.children.push(element);
      if (VOID_TAGS.has(token.tag)) continue;
      open = element;
      depth += 1;
      if (depth > MAX_DEPTH) return null;
    }
  }
  return root;
}

/** The outermost elements inside `from` that fit, in order. It never looks inside a match, so no part is read twice. */
function select(from: Element, fits: (e: Element) => boolean): Element[] {
  return from.children.flatMap((child) => (typeof child === 'string' ? [] : fits(child) ? [child] : select(child, fits)));
}

function textOf(element: Element, skip: (e: Element) => boolean = () => false): string {
  return element.children
    .map((child) => (typeof child === 'string' ? child : skip(child) ? '' : INLINE_TAGS.has(child.tag) ? textOf(child, skip) : ` ${textOf(child, skip)} `))
    .join('');
}

const isCard = (e: Element) => e.classes.includes('plrs-card');
const isSpan = (e: Element) => e.tag === 'span';
const isBlock = (e: Element) => !isSpan(e) && e.classes.some((c) => c.startsWith('plrs-card__'));

/** The labelled blocks of a card: those with no other block inside; the others are only wrappers. */
function innerBlocks(from: Element, found: Element[] = []): Element[] {
  for (const child of from.children) {
    if (typeof child === 'string') continue;
    const before = found.length;
    innerBlocks(child, found);
    if (found.length === before && isBlock(child)) found.push(child);
  }
  return found;
}

interface Card {
  name: string;
  /** The value of each labelled block, by its label in lower case. */
  values: Map<string, string>;
}

/** One card, or null when it has no name, more than one, or two registration numbers. Blocks it does not know are ignored. */
function readCard(card: Element): Card | null {
  const names = select(card, (e) => e.tag === 'h2');
  // A heading that holds another one or a block was not closed where it should be: its text is more than the name.
  if (names.length !== 1 || select(names[0]!, (e) => e.tag === 'h2' || isBlock(e)).length > 0) return null;
  const name = clean(textOf(names[0]!));
  if (name === '' || name.length > MAX_NAME || select(card, isCard).length > 0) return null;
  const values = new Map<string, string>();
  for (const block of innerBlocks(card)) {
    const spans = select(block, isSpan);
    if (spans.length < 2) continue;
    const label = clean(textOf(spans[0]!)).toLowerCase().replace(/\s*:$/, '');
    // A mark inside the value, such as a small badge, is not a part of it.
    const value = clean(textOf(spans.at(-1)!, isSpan)) || clean(textOf(spans.at(-1)!));
    if (!values.has(label)) values.set(label, value);
    else if (label === NUMBER && values.get(label) !== value) return null;
  }
  return { name, values };
}

/** The number beside the heading: null when there is none, NaN when it cannot be read or two of them differ. */
function readTotal(root: Element): number | null {
  const badges = select(root, (e) => e.tag === 'h3' || isCard(e))
    .filter((e) => !isCard(e))
    .flatMap((h3) => select(h3, (e) => e.classes.includes('badge')));
  const totals = new Set(
    badges.map((badge) => {
      const digits = textOf(badge).replace(/[\s.]/gu, '');
      return /^\d{1,6}$/.test(digits) ? Number(digits) : Number.NaN;
    }),
  );
  return totals.size === 0 ? null : totals.size === 1 ? [...totals][0]! : Number.NaN;
}

const NUMBER = 'reg. číslo';
const BIRTH_YEAR = 'rok narodenia';
const LICENCE = 'licencia do';
const CLUB = 'aktuálny oddiel - klub';

/** What the register writes when it finds nobody (checked on 2026-12-28), beside the searched word. */
const NOBODY = /žiadny hráči/i;
/** That answer has about 550 characters; one card alone is about 1,500. */
const NOBODY_MAX_LENGTH = 2000;
/** Any trace of a person: an answer that has one but no card that can be read is a changed page, never "nobody". */
const PERSON_TRACES = /plrs-|<h2|\/hraci\/[^"'\s?#]*\d|reg\.\s*(?:č|&#?\w+;)|narodenia|licencia do/i;

/** "Nobody" is only what the register says itself; an empty, unknown or failed answer is not. */
function isNobody(html: string, root: Element, total: number | null): boolean {
  return (total === null || total === 0) && html.length <= NOBODY_MAX_LENGTH && NOBODY.test(clean(textOf(root))) && !PERSON_TRACES.test(html);
}

/** From this many people on, a label that nobody has means that it was renamed, not that they all lack the value. */
const ENOUGH_CARDS = 5;

/**
 * The people of one answer, or null when it is not in the register's usual shape (DET-005 item 2). The same person listed
 * twice is kept once, with the later licence. A missing club, birth year or licence date is null; an unreadable date
 * never stops the rest (DET-004 item 6).
 */
export function parseSstzList(html: string): RegisterAnswer | null {
  const root = readTree(html);
  if (!root) return null;
  const total = readTotal(root);
  const found = select(root, isCard);
  if (found.length === 0) return isNobody(html, root, total) ? { foundCount: 0, listedCount: 0, people: [] } : null;
  // Up to a full page everybody is listed: fewer, or more, means that we do not understand the page.
  if (total === null || !(total >= found.length) || (total <= REGISTER_PAGE_SIZE && found.length !== total)) return null;

  const people = new Map<string, RegisteredPerson>();
  const labels = new Set<string>();
  for (const element of found) {
    const card = readCard(element);
    const number = card?.values.get(NUMBER) ?? '';
    if (!card || !/^\d{1,10}$/.test(number)) return null;
    const { name, values } = card;
    for (const label of values.keys()) labels.add(label);
    const year = values.get(BIRTH_YEAR) ?? '';
    const person: RegisteredPerson = {
      number,
      name,
      birthYear: /^(?:19|20)\d{2}$/.test(year) ? Number(year) : null,
      club: [...(values.get(CLUB) ?? '')].slice(0, MAX_NAME).join('') || null,
      licenceUntil: licenceDate(values.get(LICENCE) ?? ''),
    };
    const known = people.get(number);
    if (known && known.name !== name) return null; // one number, two people: the numbers are not what we think
    if (!known || (person.licenceUntil ?? '') > (known.licenceUntil ?? '')) people.set(number, person);
  }
  if (found.length >= ENOUGH_CARDS && !(labels.has(BIRTH_YEAR) && labels.has(LICENCE))) return null;
  return { foundCount: total, listedCount: found.length, people: [...people.values()] };
}

/** The token in the page's head, which the register's own page sends with a search; null when there is none that can be used. */
export function sstzToken(html: string): string | null {
  for (const token of tokens(html)) {
    if ('tag' in token && token.tag === 'meta' && attribute(token.attrs, 'name') === 'csrf-token') {
      const content = attribute(token.attrs, 'content') ?? '';
      return /^[\x21-\x7e]{1,500}$/.test(content) ? content : null; // anything else could not be sent in a header
    }
  }
  return null;
}
