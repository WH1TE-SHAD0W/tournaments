import { useId, type CSSProperties } from 'react';
import type { PublicSponsor } from '../sponsors/public-sponsors';
import { SponsorCategoryName, SponsorMark } from '../sponsors/SponsorParts';
import { groupByCategory } from '../sponsors/sponsors-model';

/** A name and text longer than this take many lines of a large card. */
const LONG_TEXT = 90;

/** How large the names and texts are drawn: the more sponsors, the smaller. */
function sizeOf(sponsors: PublicSponsor[]): 'large' | 'medium' | 'small' {
  if (sponsors.length > 12) return 'small';
  const long = sponsors.some(({ name, publicText }) => name.length + (publicText?.length ?? 0) > LONG_TEXT);
  return sponsors.length > 4 || long ? 'medium' : 'large';
}

/** The cards across the screen: one row up to four, then more rows, so up to 24 (SPN-002 item 6) make four at most. */
function columnsOf(count: number): number {
  if (count <= 4) return Math.max(count, 1);
  if (count <= 6) return 3;
  return count <= 12 ? 4 : 6;
}

/**
 * The sponsors at TV scale (SPN-008 item 2): cards that fill the room, logo first (the logo in the upper part, the name
 * and text under it), grouped by category as on the public card, with no links. The categories share one grid, so two
 * with one sponsor each stand side by side: each card is placed by its number in the whole list, and a category's heading
 * sits over its first card. It sits in `TvFit`, which draws the page smaller when the longest texts would not fit.
 */
export function TvSponsors({ sponsors }: { sponsors: PublicSponsor[] }) {
  // The page can be on screen twice: a dot's preview (DSH-007 item 9) draws it too.
  const id = useId();
  const columns = columnsOf(sponsors.length);
  const groups = groupByCategory(sponsors);
  return (
    <div className="tv-sponsors" data-size={sizeOf(sponsors)} style={{ '--columns': columns, '--rows': Math.ceil(sponsors.length / columns) } as CSSProperties}>
      {groups.map(({ category, sponsors: group }, g) => {
        // The category's first card among all of them.
        const first = groups.slice(0, g).reduce((sum, before) => sum + before.sponsors.length, 0);
        const place = (index: number, span = 1) =>
          ({ '--row': Math.floor(index / columns), '--col': (index % columns) + 1, '--span': span }) as CSSProperties;
        return (
          <section key={category} aria-labelledby={`${id}-${category}`}>
            <h2 id={`${id}-${category}`} style={place(first, Math.min(group.length, columns - (first % columns)))}>
              <SponsorCategoryName category={category} count={group.length} />
            </h2>
            <ul>
              {group.map((sponsor, i) => (
                <li className="tv-sponsor-card" key={sponsor.id} style={place(first + i)}>
                  <div className="tv-sponsor-logo">
                    <SponsorMark address={sponsor.logoUrl} />
                  </div>
                  <strong>{sponsor.name}</strong>
                  {sponsor.publicText && <span>{sponsor.publicText}</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
