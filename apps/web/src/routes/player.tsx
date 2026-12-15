import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/player')({
  component: PlayerSkeleton,
});

function PlayerSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">Profil hráča</h1>
      <p className="text-muted-foreground mt-2">Načítava sa profil hráča...</p>
    </div>
  );
}
