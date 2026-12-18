import { useQueryClient } from '@tanstack/react-query';
import { adminKey } from '../admin/admin-api';
import { SwitchSettingPanel, type SwitchSettingPanelProps } from './SwitchSettingPanel';

/**
 * The tap-to-confirm switch (TAB-003 item 4) on the setup screen: off when absent, as the server reads it
 * (`resolveTapToConfirm`). Switching it off applies the waiting refills and swaps at once (server side, #370); the hint
 * says so. The board's waiting list depends on the mode, so it is read again the next time the board needs it.
 */
export function QueueSettingsPanel(props: SwitchSettingPanelProps) {
  const queryClient = useQueryClient();
  return (
    <SwitchSettingPanel
      {...props}
      setting={{
        key: 'tapToConfirm',
        defaultOn: false,
        texts: 'setup.queueSettings',
        className: 'admin-setup-queuesettings',
        afterSave: () => void queryClient.invalidateQueries({ queryKey: adminKey('control-room') }),
      }}
    />
  );
}
