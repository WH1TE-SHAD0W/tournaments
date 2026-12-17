import { LayoutGrid, List, Trophy, User, Users } from 'lucide-react';
import { ComingSoon } from './ComingSoon';

/** The five tabs until their own issues bring the content (DSH-002 to DSH-006). */
export const TablesTab = () => <ComingSoon tab="tables" icon={<LayoutGrid />} />;
export const MatchesTab = () => <ComingSoon tab="matches" icon={<List />} />;
export const GroupsTab = () => <ComingSoon tab="groups" icon={<Users />} />;
export const PlayoffsTab = () => <ComingSoon tab="playoffs" icon={<Trophy />} />;
export const PlayerViewTab = () => <ComingSoon tab="player" icon={<User />} />;
