import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PlayerName } from '@/components/PlayerName';
import type { MatchNames } from './match-names';

/** "A proti B" with each nickname after its name (REG-008 item 6); an open side is shown as the unknown player. */
export function MatchPlayers({ match, afterA, afterB }: { match: MatchNames; afterA?: ReactNode; afterB?: ReactNode }) {
  const { t } = useTranslation('control-room');
  const unknown = t('card.unknownPlayer');
  return (
    <>
      {match.playerA === null ? unknown : <PlayerName player={{ name: match.playerA, nickname: match.nicknameA }} />}
      {afterA} <i>{t('card.versus')}</i>{' '}
      {match.playerB === null ? unknown : <PlayerName player={{ name: match.playerB, nickname: match.nicknameB }} />}
      {afterB}
    </>
  );
}
