import { createFileRoute } from '@tanstack/react-router';
import { IssuesScreen } from '@/features/control-room/IssueFlagsPanel';

// The open issue flags (TAB-006 item 2), the prototype's IssuesView; the same list is on the control room board.
export const Route = createFileRoute('/admin/issues')({
  component: IssuesScreen,
});
