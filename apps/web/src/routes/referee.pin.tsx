import { createFileRoute } from '@tanstack/react-router';
import { RefereePinScreen } from '../features/referee/pin';

export const Route = createFileRoute('/referee/pin')({
  component: RefereePinScreen,
});
