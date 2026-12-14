import { createFileRoute } from '@tanstack/react-router';

export type IndexSearch = Record<string, never>;

function IndexComponent() {
  return <div />;
}

export const Route = createFileRoute('/')({
  validateSearch: (_search: Record<string, unknown>): IndexSearch => ({}),
  component: IndexComponent,
});
