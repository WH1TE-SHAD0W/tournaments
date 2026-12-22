import { describe, expect, it } from 'vitest';
import { LOGO_MAX_BYTES as SERVER_LOGO_MAX } from '../../../../../server/src/modules/sponsors/logo-file';
import { MAX_SPONSORS as SERVER_MAX, SPONSOR_LIMITS as SERVER_LIMITS, sponsorBodySchema } from '../../../../../server/src/modules/sponsors/validation';
import {
  LOGO_MAX_BYTES,
  MAX_SPONSORS,
  SPONSOR_CATEGORIES,
  SPONSOR_LIMITS,
  bodyOf,
  formOf,
  groupByCategory,
  invalidFields,
  movedOrder,
  type Sponsor,
  type SponsorCategory,
  type SponsorForm,
} from '../sponsors-model';

const sponsor = (id: string, category: SponsorCategory): Sponsor => ({
  id,
  name: `Sponzor ${id}`,
  category,
  publicText: null,
  websiteUrl: null,
  cateringItem: category === 'catering' ? 'Hot dog' : null,
  thankYouText: null,
  logo: null,
});
const form = (changes: Partial<SponsorForm> = {}): SponsorForm => ({ ...formOf(null), name: 'Pekáreň Kováč', ...changes });

describe('SPN-006: the rules of the sponsors panel', () => {
  it('SPN-006 AC2: the panel has the limits of the server (SPN-002, SPN-003)', () => {
    expect(SPONSOR_LIMITS).toEqual(SERVER_LIMITS);
    expect(MAX_SPONSORS).toBe(SERVER_MAX);
    expect(LOGO_MAX_BYTES).toBe(SERVER_LOGO_MAX);
  });

  it.each<[string, Partial<SponsorForm>, string[]]>([
    ['a plain sponsor', {}, []],
    ['no name', { name: '   ' }, ['name']],
    ['a name of 80 emoji', { name: '🏓'.repeat(80) }, []],
    ['a name of 81 characters', { name: 'a'.repeat(81) }, ['name']],
    ['a public text of 121 characters', { publicText: 'a'.repeat(121) }, ['publicText']],
    ['an http link', { websiteUrl: 'http://pekaren.example' }, ['websiteUrl']],
    ['a link without a scheme', { websiteUrl: 'pekaren.example' }, ['websiteUrl']],
    ['an https link', { websiteUrl: ' https://pekaren.example/a?b=1 ' }, []],
    ['catering without an item', { category: 'catering' }, ['cateringItem']],
    ['catering with an item', { category: 'catering', cateringItem: 'Hot dog', thankYouText: 'Dobrú chuť!' }, []],
    ['a long thank-you', { category: 'catering', cateringItem: 'Hot dog', thankYouText: 'a'.repeat(161) }, ['thankYouText']],
    ['a long item typed before another category was chosen', { category: 'media', cateringItem: 'a'.repeat(61) }, []],
  ])('SPN-006 AC2: refuses the same fields as the server: %s', (_name, changes, refused) => {
    const body = bodyOf(form(changes));
    expect(invalidFields(body)).toEqual(refused);
    const server = sponsorBodySchema.safeParse(body);
    expect(server.success ? [] : [...new Set(server.error.issues.map((issue) => issue.path[0]))]).toEqual(refused);
  });

  it('SPN-006 AC3: groups by category in the order of the public card and leaves out an empty category', () => {
    const list = [sponsor('a', 'other'), sponsor('b', 'catering'), sponsor('c', 'main'), sponsor('d', 'catering')];
    expect(groupByCategory(list).map((g) => [g.category, g.sponsors.map((s) => s.id)])).toEqual([
      ['main', ['c']],
      ['catering', ['b', 'd']],
      ['other', ['a']],
    ]);
    expect(SPONSOR_CATEGORIES).toEqual(['main', 'catering', 'media', 'other']);
  });

  it('SPN-006 AC3: a move swaps two neighbours of one category and leaves the others in their places', () => {
    const list = [sponsor('a', 'other'), sponsor('b', 'catering'), sponsor('c', 'main'), sponsor('d', 'catering')];
    expect(movedOrder(list, 'd', -1)).toEqual(['a', 'd', 'c', 'b']);
    expect(movedOrder(list, 'b', 1)).toEqual(['a', 'd', 'c', 'b']);
    expect(movedOrder(list, 'b', -1)).toBeNull();
    expect(movedOrder(list, 'd', 1)).toBeNull();
    expect(movedOrder(list, 'c', 1)).toBeNull();
    expect(movedOrder(list, 'gone', 1)).toBeNull();
  });
});
