import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: IndexSkeleton,
});

function IndexSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">Rally — Slovenský pohár</h1>
      <p className="text-muted-foreground mt-2">Vitajte. Načítava sa hlavná stránka...</p>
    </div>
  );
}
