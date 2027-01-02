import { useState } from 'react';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { downloadFile } from '../../lib/download';
import Modal from '../Modal';
import RowMenu from '../page/RowMenu';

// what: { view: 'class' | 'lesson' | 'compare', … } as the gradebook's export takes it
export default function ExportMenu({ what, name, disabled }) {
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(null);
  const filter = Object.fromEntries(Object.entries(what).filter(([, v]) => v));
  const run = work => async () => {
    setBusy(true);
    try { await work(); } catch (e) { tell('The export didn’t work', e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <RowMenu text={busy ? 'Exporting…' : 'Export'} items={[
        { label: 'Google Sheet in My Drive', disabled: busy || disabled, onClick: run(async () => setSheet((await api.post('/gradebook/google-sheet', filter)).url)) },
        { label: 'Spreadsheet File', disabled: busy || disabled, onClick: run(() => downloadFile(`/gradebook/export.csv?${new URLSearchParams(filter)}`, `${name || 'Gradebook'}.csv`)) },
      ]} />
      {sheet && (
        <Modal title="Your Google Sheet Is Ready" onClose={() => setSheet(null)} footer={(
          <a href={sheet} target="_blank" rel="noreferrer" className="btn-primary" onClick={() => setSheet(null)}>Open Google Sheet</a>
        )}>
          <p className="text-slate-700">It is in your Google Drive, and only you can open it until you share it. Later scores don’t change it.</p>
        </Modal>
      )}
    </>
  );
}
