import { createFileRoute } from '@tanstack/react-router';
import { DetectionsScreen } from '@/features/detection/DetectionsScreen';
import { playerSearch } from '@/features/detection/player-search';

export const Route = createFileRoute('/admin/t/$tournamentId/detections')({
  validateSearch: playerSearch,
  component: Detections,
});

function Detections() {
  const { player } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <DetectionsScreen playerId={player} onShowAll={() => void navigate({ search: {}, replace: true })} />;
}
