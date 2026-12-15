import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/referee')({
  component: RefereeSkeleton,
});

function RefereeSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">Rozhodcovská konzola</h1>
      <p className="text-muted-foreground mt-2">Načítava sa konzola rozhodcu...</p>
    </div>
  );
}
