import './sponsors-card.css';
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTournamentId } from '@/lib/tournament-path';
import { usePublicSponsors, type PublicSponsor } from './public-sponsors';
import { groupByCategory } from './sponsors-model';

/**
 * The card "Partneri turnaja" at the end of the public tabs and of the registration page (SPN-007), composed from the
 * prototype's panel and group-card parts (ADR 0015). It is an extra: with no sponsors, while they load and when they
 * cannot be read there is nothing on the page, never an error.
 */
export function SponsorsCard() {
  const { t } = useTranslation('sponsors');
  const { data } = usePublicSponsors(useTournamentId());
  if (!data?.length) return null;
  return (
    <section className="sponsors-card" aria-labelledby="sponsors-card-title">
      <h2 id="sponsors-card-title">{t('card.title')}</h2>
      {groupByCategory(data).map(({ category, sponsors }) => (
        <div className="sponsors-card-group" key={category}>
          <h3 id={`sponsors-card-${category}`}>{sponsors.length > 1 ? t(`categoryPlural.${category}`) : t(`category.${category}`)}</h3>
          <ul aria-labelledby={`sponsors-card-${category}`}>
            {sponsors.map((sponsor) => (
              <li key={sponsor.id}>
                <SponsorTile sponsor={sponsor} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Item 4: a sponsor with a link is a link in a new tab; one without is plain text. */
function SponsorTile({ sponsor }: { sponsor: PublicSponsor }) {
  const { t } = useTranslation('sponsors');
  const content = (
    <>
      <SponsorMark address={sponsor.logoUrl} />
      <span className="sponsors-card-text">
        <strong>{sponsor.name}</strong>
        {sponsor.publicText && <span>{sponsor.publicText}</span>}
      </span>
    </>
  );
  if (!sponsor.websiteUrl) return <div className="sponsors-card-tile">{content}</div>;
  return (
    <a className="sponsors-card-tile" href={sponsor.websiteUrl} target="_blank" rel="noopener noreferrer">
      {content}{' '}
      <span className="sr-only">{t('card.newTab')}</span>
      <ExternalLink aria-hidden="true" />
    </a>
  );
}

/** The logo beside the name, so it needs no text of its own; one that does not load leaves the name (item 5). */
function SponsorMark({ address }: { address: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (address === null || broken === address) return null;
  return <img src={address} alt="" loading="lazy" onError={() => setBroken(address)} />;
}
