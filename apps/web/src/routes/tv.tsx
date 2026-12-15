import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/tv')({
  component: TvSkeleton,
});

function TvSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">TV Režim</h1>
      <p className="text-muted-foreground mt-2">Načítava sa televízny režim...</p>
    </div>
  );
}
