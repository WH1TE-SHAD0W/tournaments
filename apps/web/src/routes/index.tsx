import { createFileRoute } from '@tanstack/react-router';
import { StartPage } from '@/features/start/StartPage';

/** `/` is the platform's start page (DSH-008); it no longer redirects to a tournament's tabs. */
export const Route = createFileRoute('/')({
  component: StartPage,
});
