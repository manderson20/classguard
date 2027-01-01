import InstructionsLink from '../../components/InstructionsLink';
import { ActionAudit } from './auditParts';

const ACTIONS = {
  started: ['info', 'Session Started'],
  ended:   ['off',  'Session Ended'],
  request: ['warn', 'Change Made'],
};

export default function ImpersonationAuditPage() {
  return (
    <ActionAudit title="Impersonation Audit" path="/impersonation/audit" people={[['admin', 'Admin'], ['teacher', 'Viewing As']]} actions={ACTIONS}>
      Every time someone used View as This Teacher, with each change they made. Entries can&apos;t be edited or
      deleted. <InstructionsLink to="impersonation-audit" />
    </ActionAudit>
  );
}
