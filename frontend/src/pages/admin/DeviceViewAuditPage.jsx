import InstructionsLink from '../../components/InstructionsLink';
import { ActionAudit } from './auditParts';

const ACTIONS = {
  live_view_started:      ['info', 'Live View Started'],
  live_view_stopped:      ['off',  'Live View Ended'],
  screenshot_viewed:      ['info', 'Screenshot Viewed'],
  concern_viewed:         ['info', 'Typed Words Viewed'],
  screenshot_list_viewed: ['info', 'Screenshot List Viewed'],
  ai_chat_viewed:         ['info', 'AI Chat Opened'],
  ai_chat_reviewed:       ['good', 'AI Chat Reviewed'],
  ai_chat_deleted:        ['bad',  'AI Chat Deleted'],
};

export default function DeviceViewAuditPage() {
  return (
    <ActionAudit title="Device View Audit" path="/live-view/audit" people={[['viewer', 'Viewer'], ['student', 'Person Viewed']]} actions={ACTIONS}>
      Every time someone viewed a student&apos;s screen or screenshots, or opened an AI chat. Entries can&apos;t be edited or
      deleted. <InstructionsLink to="device-view-audit" />
    </ActionAudit>
  );
}
