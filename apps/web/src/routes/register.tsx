import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/register')({
  component: RegisterSkeleton,
});

function RegisterSkeleton() {
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">Registrácia</h1>
      <p className="text-muted-foreground mt-2">Načítava sa registračný formulár...</p>
    </div>
  );
}
