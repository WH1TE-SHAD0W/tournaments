/** Pure rules of the sponsors panel (SPN-006). No I/O: the server decides what is saved (SPN-002, SPN-003). */

/** SPN-004 item 2: the categories in the order the public card shows them. */
export const SPONSOR_CATEGORIES = ['main', 'catering', 'media', 'other'] as const;
export type SponsorCategory = (typeof SPONSOR_CATEGORIES)[number];

/** SPN-002 items 2, 3 and 5: the server's limits, in characters. */
export const SPONSOR_LIMITS = { name: 80, publicText: 120, websiteUrl: 500, cateringItem: 60, thankYouText: 160 } as const;
/** SPN-002 item 6. */
export const MAX_SPONSORS = 24;
/** SPN-003 item 3: the largest logo; a larger file is refused here before it is sent. */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** What the file picker offers; the server still checks the type by the file's content. */
export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

/** A sponsor as the console reads it. */
export interface Sponsor {
  id: string;
  name: string;
  category: SponsorCategory;
  publicText: string | null;
  websiteUrl: string | null;
  cateringItem: string | null;
  thankYouText: string | null;
  logo: { version: string } | null;
}

/** The form's values as typed. A hidden item or thank-you text is kept, so changing the category back shows it again. */
export interface SponsorForm {
  name: string;
  category: SponsorCategory;
  cateringItem: string;
  thankYouText: string;
  publicText: string;
  websiteUrl: string;
}
export type SponsorField = keyof SponsorForm;

/** The fields in the order they stand in the form: the first refused one gets the focus. */
export const FORM_FIELDS = ['name', 'category', 'cateringItem', 'thankYouText', 'publicText', 'websiteUrl'] as const satisfies readonly SponsorField[];

/** What the server takes for one sponsor (SPN-002): an empty optional text is null. */
export type SponsorBody = Omit<Sponsor, 'id' | 'logo'>;

export function formOf(sponsor: Sponsor | null): SponsorForm {
  return {
    name: sponsor?.name ?? '',
    category: sponsor?.category ?? 'other',
    cateringItem: sponsor?.cateringItem ?? '',
    thankYouText: sponsor?.thankYouText ?? '',
    publicText: sponsor?.publicText ?? '',
    websiteUrl: sponsor?.websiteUrl ?? '',
  };
}

export function bodyOf(form: SponsorForm): SponsorBody {
  const catering = form.category === 'catering';
  const text = (value: string) => value.trim() || null;
  return {
    name: form.name.trim(),
    category: form.category,
    publicText: text(form.publicText),
    websiteUrl: text(form.websiteUrl),
    cateringItem: catering ? text(form.cateringItem) : null,
    thankYouText: catering ? text(form.thankYouText) : null,
  };
}

/** The fields the server would refuse (SPN-002 items 2, 3 and 5), in form order. */
export function invalidFields(body: SponsorBody): SponsorField[] {
  const tooLong = (field: keyof typeof SPONSOR_LIMITS) => [...(body[field] ?? '')].length > SPONSOR_LIMITS[field];
  const refused: Record<SponsorField, boolean> = {
    name: body.name === '' || tooLong('name'),
    category: false,
    cateringItem: (body.category === 'catering' && body.cateringItem === null) || tooLong('cateringItem'),
    thankYouText: tooLong('thankYouText'),
    publicText: tooLong('publicText'),
    websiteUrl: tooLong('websiteUrl') || (body.websiteUrl !== null && !/^https:\/\/[^\s/\\]\S*$/i.test(body.websiteUrl)),
  };
  return FORM_FIELDS.filter((field) => refused[field]);
}

/** SPN-006 item 3: the sponsors by category, in the order of the public card; a category without sponsors is left out. */
export function groupByCategory<T extends { category: SponsorCategory }>(sponsors: readonly T[]): { category: SponsorCategory; sponsors: T[] }[] {
  return SPONSOR_CATEGORIES.map((category) => ({ category, sponsors: sponsors.filter((s) => s.category === category) })).filter(
    (group) => group.sponsors.length > 0,
  );
}

/**
 * SPN-006 item 3: every sponsor's id in the new order after one moves up (-1) or down (1) within its category, or null
 * when it already stands first or last there. The other categories keep their places.
 */
export function movedOrder(sponsors: readonly Sponsor[], id: string, step: -1 | 1): string[] | null {
  const sponsor = sponsors.find((s) => s.id === id);
  if (!sponsor) return null;
  const same = sponsors.filter((s) => s.category === sponsor.category);
  const neighbour = same[same.indexOf(sponsor) + step];
  if (!neighbour) return null;
  const swap: Record<string, string> = { [id]: neighbour.id, [neighbour.id]: id };
  return sponsors.map((s) => swap[s.id] ?? s.id);
}
