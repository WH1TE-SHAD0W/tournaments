import { SwitchSettingPanel, type SwitchSettingPanelProps } from './SwitchSettingPanel';

/**
 * Whether the TV card shows a player's used timeout (ADM-002 item 1, SCO-009 item 6): the `tvTimeoutIcon` settings key,
 * on when absent, as the server reads it (`resolveTvTimeoutIcon`). The TV reads the public tournament again within a
 * minute, so the change reaches it without a reload. Composed (ADR 0015) like the queue switch.
 */
export function TvSettingsPanel(props: SwitchSettingPanelProps) {
  return (
    <SwitchSettingPanel
      {...props}
      setting={{ key: 'tvTimeoutIcon', defaultOn: true, texts: 'setup.tvSettings', className: 'admin-setup-tvsettings' }}
    />
  );
}
