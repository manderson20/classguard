import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { downloadFile } from '../../lib/download';
import InstructionsLink from '../InstructionsLink';
import Modal from '../Modal';

// The day on this computer's clock, as a date field wants it.
const day = (ago = 0) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-CA');

// One student's browsing history as a file (backend/src/services/studentHistory.js).
export default function ExportHistory({ student, onClose }) {
  const [days, setDays] = useState({ from: day(30), to: day() });
  const [making, setMaking] = useState(null);
  const [problem, setProblem] = useState(null);
  const valid = !!days.from && !!days.to && days.from <= days.to;

  const { data: found, error, isFetching } = useQuery({
    queryKey: ['student-history', student.id, days], enabled: valid, retry: false, placeholderData: keepPreviousData,
    queryFn: () => api.get(`/student-history/${student.id}?${new URLSearchParams(days)}`),
  });
  const counted = valid && !error && !isFetching && found;
  const set = key => e => { setDays({ ...days, [key]: e.target.value }); setProblem(null); };

  const download = async format => {
    setProblem(null);
    setMaking(format);
    const who = (student.full_name || student.email).replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase();
    try {
      await downloadFile(`/student-history/${student.id}/export?${new URLSearchParams({ ...days, format })}`, `browsing-history-${who}-${days.from}-to-${days.to}.${format}`);
      onClose();
    } catch (err) {
      setProblem(err.message);
      setMaking(null);
    }
  };

  const ready = counted && found.pages > 0 && !making;
  return (
    <Modal title="Export History" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-secondary" disabled={!ready} onClick={() => download('csv')}>{making === 'csv' ? 'Making File…' : 'Download Spreadsheet'}</button>
      <button type="button" className="btn-primary" disabled={!ready || !found.pdf} onClick={() => download('pdf')}>{making === 'pdf' ? 'Making File…' : 'Download PDF'}</button>
    </div>}>
      <p className="text-sm text-slate-600 mb-4">
        Every page {student.full_name || student.email} opened or tried to open in Chrome. Each export is recorded in the Device View
        Audit with your name. <InstructionsLink to="browser-history" />
      </p>
      <div className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-700">
        <label>Start Date
          <input type="date" className="input text-sm mt-1" value={days.from} max={days.to || day()} onChange={set('from')} />
        </label>
        <label>End Date
          <input type="date" className="input text-sm mt-1" value={days.to} min={days.from} max={day()} onChange={set('to')} />
        </label>
      </div>
      <div className="mt-4 text-sm text-slate-700 space-y-2" aria-live="polite">
        {!valid && <p>Choose a start date that isn&rsquo;t after the end date.</p>}
        {valid && !error && !counted && <p className="text-slate-500">Counting…</p>}
        {counted && (<>
          <p>{found.pages === 0 ? 'No pages in this period.' : <><strong>{found.pages.toLocaleString()}</strong> {found.pages === 1 ? 'page' : 'pages'}, {found.blocked.toLocaleString()} of them blocked</>}</p>
          {found.nothing_before && <p>ClassHawk has no history from before {new Date(found.nothing_before).toLocaleDateString([], { dateStyle: 'long' })}.</p>}
          {!found.pdf && <p>That is too much for a PDF. Choose fewer days, or download the spreadsheet.</p>}
        </>)}
      </div>
      {(problem || (valid && error)) && <p role="alert" className="text-sm text-red-600 mt-3">{problem || error.message}</p>}
    </Modal>
  );
}
