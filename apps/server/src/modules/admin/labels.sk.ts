/**
 * Slovak labels for the admin CSV exports (ADM-007 AC1, I18N-003 AC2).
 * Terms follow the glossary in docs/05-slovak.md. Another language is another
 * labels file with the same shape, registered in `labels.ts`.
 */
export interface ExportLabels {
  matchesHeaders: readonly string[];
  stage: Record<'group' | 'playoff', string>;
  status: Record<'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled', string>;
  setInProgress: string;
  filename: string;
}

export const labelsSk: ExportLabels = {
  matchesHeaders: [
    'Kategória',
    'Fáza',
    'Skupina',
    'Kolo',
    'Hráč A',
    'Hráč B',
    'Sety',
    'Výsledok v setoch',
    'Stav',
    'Víťaz',
    'Stôl',
  ],
  stage: { group: 'Skupina', playoff: 'Play-off' },
  status: {
    scheduled: 'Naplánovaný',
    called: 'Vyvolaný',
    in_play: 'Prebieha',
    completed: 'Odohraný',
    walkover: 'Kontumácia',
    retired: 'Vzdanie',
    cancelled: 'Zrušený',
  },
  setInProgress: 'prebieha',
  filename: 'zapasy.csv',
};
