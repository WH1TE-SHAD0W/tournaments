import { Outlet, createFileRoute } from '@tanstack/react-router';

// The layout of the referee pages: the list at /referee, the PIN screen at /referee/pin, the match at /referee/match/<id>.
export const Route = createFileRoute('/t/$tournamentId/referee')({
  component: Outlet,
});
