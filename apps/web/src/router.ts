import { createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';

/** Application router built from the generated file-based route tree. */
export const router = createRouter({
  routeTree,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
