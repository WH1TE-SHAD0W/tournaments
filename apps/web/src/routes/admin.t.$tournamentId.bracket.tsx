import { createFileRoute } from '@tanstack/react-router';
import { BracketSection } from '@/features/playoffs/BracketSection';
import { divisionSearch } from '@/features/playoffs/division-search';

// The bracket section (#1118): a card per division with its play-off state, then the admin bracket preview (BRK-002
// item 2, BRK-003 item 1, BRK-004): qualifiers and cut line, both modes, confirm. `?division=` picks the preview.
export const Route = createFileRoute('/admin/t/$tournamentId/bracket')({
  validateSearch: divisionSearch,
  component: BracketRoute,
});

function BracketRoute() {
  const { tournamentId } = Route.useParams();
  const { division } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <BracketSection
      tournamentId={tournamentId}
      division={division ?? null}
      onChooseDivision={(id) => void navigate({ search: { division: id }, replace: true })}
    />
  );
}
