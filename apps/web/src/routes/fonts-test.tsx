import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/fonts-test')({
  component: FontsTestComponent,
});

function FontsTestComponent() {
  const lowercase = 'á ä č ď é í ĺ ľ ň ó ô ŕ š ť ú ý ž';
  const uppercase = 'Á Ä Č Ď É Í Ĺ Ľ Ň Ó Ô Ŕ Š Ť Ú Ý Ž';

  return (
    <div className="min-h-screen bg-background text-foreground p-8 space-y-8 font-sans">
      <h1 className="text-3xl font-bold">I18N-004: Slovak Diacritics & Fonts Test</h1>
      <p className="text-muted-foreground">
        Verifying self-hosted Geist and Geist Mono fonts with Slovak diacritics across weights.
      </p>

      <div className="space-y-6">
        <section className="bg-card p-6 rounded-xl border border-border space-y-4">
          <h2 className="text-xl font-semibold text-primary">Geist Sans (Variable)</h2>
          
          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">Light (300)</div>
            <div className="text-2xl font-light">{lowercase}</div>
            <div className="text-2xl font-light">{uppercase}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">Normal / Regular (400)</div>
            <div className="text-2xl font-normal">{lowercase}</div>
            <div className="text-2xl font-normal">{uppercase}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">Medium (500)</div>
            <div className="text-2xl font-medium">{lowercase}</div>
            <div className="text-2xl font-medium">{uppercase}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">SemiBold (600)</div>
            <div className="text-2xl font-semibold">{lowercase}</div>
            <div className="text-2xl font-semibold">{uppercase}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">Bold (700)</div>
            <div className="text-2xl font-bold">{lowercase}</div>
            <div className="text-2xl font-bold">{uppercase}</div>
          </div>
        </section>

        <section className="bg-card p-6 rounded-xl border border-border space-y-4 font-mono">
          <h2 className="text-xl font-semibold text-primary">Geist Mono (Variable)</h2>
          
          <div className="space-y-2">
            <div className="text-sm text-muted-foreground font-sans">Regular (400)</div>
            <div className="text-2xl font-normal">{lowercase}</div>
            <div className="text-2xl font-normal">{uppercase}</div>
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground font-sans">Bold (700)</div>
            <div className="text-2xl font-bold">{lowercase}</div>
            <div className="text-2xl font-bold">{uppercase}</div>
          </div>
        </section>
      </div>
    </div>
  );
}
