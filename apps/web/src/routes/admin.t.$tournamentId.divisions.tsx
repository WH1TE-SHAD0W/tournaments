import { createFileRoute } from '@tanstack/react-router';
import { DivisionsScreen } from '@/features/divisions/DivisionsScreen';
import { poolSearch } from '@/features/divisions/pool-search';

// The divisions section (DIV-003 AC1): create, rename, split and merge until a division's groups lock. The pool on
// screen is the URL query `?pool=sstz` (DIV-015 item 2), so a reload keeps it.
export const Route = createFileRoute('/admin/t/$tournamentId/divisions')({
  validateSearch: poolSearch,
  component: DivisionsRoute,
});

function DivisionsRoute() {
  const { pool } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <DivisionsScreen pool={pool ?? 'regular'} onPoolChange={(next) => void navigate({ search: next === 'sstz' ? { pool: next } : {}, replace: true })} />;
}
