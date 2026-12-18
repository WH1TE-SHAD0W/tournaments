import { createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { NotFoundScreen } from './features/tournament-site/NotFoundScreen';

/** Application router built from the generated file-based route tree. */
export const router = createRouter({
  routeTree,
  // An address that is no page, including the old ones without a tournament (ADM-013 item 4, DSH-010).
  defaultNotFoundComponent: NotFoundScreen,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
