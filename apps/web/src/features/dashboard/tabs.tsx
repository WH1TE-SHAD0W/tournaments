import { LayoutGrid, Trophy } from 'lucide-react';
import { ComingSoon } from './ComingSoon';

export { MatchesTab } from './MatchesTab';
export { GroupsTab } from './GroupsTab';
export { PlayerViewTab } from './PlayerViewTab';

/** The tabs whose own issues have not brought their content yet (DSH-002, DSH-005). */
export const TablesTab = () => <ComingSoon tab="tables" icon={<LayoutGrid />} />;
export const PlayoffsTab = () => <ComingSoon tab="playoffs" icon={<Trophy />} />;
