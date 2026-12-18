import { BracketOverview } from './BracketOverview';
import { BracketPreviewScreen } from './BracketPreviewScreen';

/**
 * The bracket section (#1118): the division cards first, then the preview of the chosen division. "Otvoriť pavúk" on
 * a card chooses that division and brings its preview into view.
 */
export function BracketSection({
  tournamentId,
  division,
  onChooseDivision,
}: {
  tournamentId: string;
  division: string | null;
  onChooseDivision: (divisionId: string) => void;
}) {
  const openBracket = (id: string) => {
    onChooseDivision(id);
    // After the choice has rendered: the preview is the next block on the page.
    requestAnimationFrame(() => document.getElementById('bracket-preview')?.scrollIntoView({ block: 'start' }));
  };
  return (
    <div className="flex flex-col gap-6">
      <div className="admin-screen-content">
        <BracketOverview tournamentId={tournamentId} onOpenBracket={openBracket} />
      </div>
      <BracketPreviewScreen division={division} onChooseDivision={onChooseDivision} />
    </div>
  );
}
