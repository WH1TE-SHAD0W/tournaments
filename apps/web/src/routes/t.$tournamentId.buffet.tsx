import { createFileRoute } from '@tanstack/react-router';
import { BuffetPlaceholder } from '@/features/buffet/BuffetPlaceholder';

// The buffet page of one tournament (PLT-014 item 1, BUF-004). Its PIN screen and table come with #1089 and #1090;
// until then the page says it is being prepared and shows no data (PLT-014 item 3).
export const Route = createFileRoute('/t/$tournamentId/buffet')({
  component: BuffetRoute,
});

function BuffetRoute() {
  const { tournamentId } = Route.useParams();
  return <BuffetPlaceholder tournamentId={tournamentId} />;
}
