import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';

// Starts a sync on the server, then rereads the status until it has finished.
// className replaces the small style.
export default function SyncButton({ label, endpoint, body, confirmText, confirmDetail, className }) {
  const qc = useQueryClient();
  const [state, setState] = useState('idle');
  const run = async () => {
    if (confirmText && !await ask({ title: confirmText, text: confirmDetail, action: label })) return;
    setState('running');
    try {
      await api.post(endpoint, body); // server responds immediately, then syncs in the background
      setState('ok');
      // Re-check status a couple of times to pick up the real outcome
      // (success/failure + device count) once the background sync finishes.
      setTimeout(() => qc.invalidateQueries({ queryKey: ['integrations-status'] }), 2500);
      // A sync of a whole district takes minutes.
      for (const wait of [6, 20, 60, 120, 240]) setTimeout(() => qc.invalidateQueries({ queryKey: ['integrations-status'] }), wait * 1000);
      setTimeout(() => qc.invalidateQueries({ queryKey: ['int-devices'] }), 6000);
      setTimeout(()=>setState('idle'), 3000);
    }
    catch { setState('err'); setTimeout(()=>setState('idle'), 4000); }
  };
  return (
    <button onClick={run} disabled={state==='running'}
      className={className || `text-xs px-3 py-1 rounded-lg font-medium transition-colors
        ${state==='ok'  ? 'bg-green-100 text-green-700' :
          state==='err' ? 'bg-red-100 text-red-600' :
          state==='running' ? 'bg-slate-100 text-slate-400 cursor-wait' :
          'bg-primary-50 text-primary-700 hover:bg-primary-100'}`}>
      {state==='running'?'Syncing…':state==='ok'?'Started':state==='err'?'Failed':label}
    </button>
  );
}
