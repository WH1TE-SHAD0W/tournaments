import { LayoutGrid } from 'lucide-react';
import { ComingSoon } from './ComingSoon';

export { MatchesTab } from './MatchesTab';
export { GroupsTab } from './GroupsTab';
export { PlayerViewTab } from './PlayerViewTab';
export { PlayoffsTab } from './playoffs/PlayoffsTab';

/** The tabs whose own issues have not brought their content yet (DSH-002). */
export const TablesTab = () => <ComingSoon tab="tables" icon={<LayoutGrid />} />;
