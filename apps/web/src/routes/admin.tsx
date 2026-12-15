import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/admin')({
  component: AdminSkeleton,
});

function AdminSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">Administrácia</h1>
      <p className="text-muted-foreground mt-2">Načítava sa administračná konzola...</p>
    </div>
  );
}
