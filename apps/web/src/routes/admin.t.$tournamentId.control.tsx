import { createFileRoute } from '@tanstack/react-router';
import { ControlRoomBoard } from '@/features/control-room/ControlRoomBoard';

export const Route = createFileRoute('/admin/t/$tournamentId/control')({
  component: ControlRoomBoard,
});
