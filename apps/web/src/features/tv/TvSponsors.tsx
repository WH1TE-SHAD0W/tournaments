import { useId } from 'react';
import type { PublicSponsor } from '../sponsors/public-sponsors';
import { SponsorCategoryName, SponsorMark } from '../sponsors/SponsorParts';
import { groupByCategory } from '../sponsors/sponsors-model';

/** A name and text longer than this take many lines beside the large logo. */
const LONG_TEXT = 90;

/**
 * How large the cards are drawn: few sponsors fill the screen, up to 24 (SPN-002 item 6) stay on the one page. A few with
 * long texts take the middle size: at the large one `TvFit` would have to shrink the page until they read smaller.
 */
function sizeOf(sponsors: PublicSponsor[]): 'large' | 'medium' | 'small' {
  if (sponsors.length > 12) return 'small';
  const long = sponsors.some(({ name, publicText }) => name.length + (publicText?.length ?? 0) > LONG_TEXT);
  return sponsors.length > 6 || long ? 'medium' : 'large';
}

/**
 * The sponsors at TV scale (SPN-008 item 2), composed from the TV card: grouped by category as on the public card, each
 * with its logo, name and text, and no links. It sits in `TvFit`, which draws the whole page smaller when the longest
 * texts would not fit.
 */
export function TvSponsors({ sponsors }: { sponsors: PublicSponsor[] }) {
  // The page can be on screen twice: a dot's preview (DSH-007 item 9) draws it too.
  const id = useId();
  return (
    <div className="tv-sponsors" data-size={sizeOf(sponsors)}>
      {groupByCategory(sponsors).map(({ category, sponsors: group }) => (
        <section key={category} aria-labelledby={`${id}-${category}`}>
          <h2 id={`${id}-${category}`}><SponsorCategoryName category={category} count={group.length} /></h2>
          <ul>
            {group.map((sponsor) => (
              <li className="tv-sponsor-card" key={sponsor.id}>
                <SponsorMark address={sponsor.logoUrl} />
                <div>
                  <strong>{sponsor.name}</strong>
                  {sponsor.publicText && <span>{sponsor.publicText}</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
