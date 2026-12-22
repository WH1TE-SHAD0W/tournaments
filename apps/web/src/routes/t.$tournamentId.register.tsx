import { Outlet, createFileRoute } from '@tanstack/react-router';
import { SponsorsCard } from '@/features/sponsors/SponsorsCard';

export const Route = createFileRoute('/t/$tournamentId/register')({
  component: RegisterLayout,
});

/** SPN-007 items 1 and 5: the sponsors card ends the page in every state: the form, closed, full and after submitting. */
function RegisterLayout() {
  return (
    <>
      <Outlet />
      <div className="sponsors-card-page"><SponsorsCard /></div>
    </>
  );
}
