import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SponsorCategory } from './sponsors-model';

/** The heading of a group of sponsors, plural when there are several (SPN-007 item 5): the public card's and the TV's. */
export function SponsorCategoryName({ category, count }: { category: SponsorCategory; count: number }) {
  const { t } = useTranslation('sponsors');
  return <>{count > 1 ? t(`categoryPlural.${category}`) : t(`category.${category}`)}</>;
}

/** The logo beside the name, so it needs no text of its own; one that does not load leaves the name (item 5). */
export function SponsorMark({ address }: { address: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (address === null || broken === address) return null;
  return <img src={address} alt="" loading="lazy" onError={() => setBroken(address)} />;
}
