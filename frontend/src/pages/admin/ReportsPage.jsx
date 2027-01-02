import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import PageHeader from '../../components/page/PageHeader';
import MonthlyFilteringReport from '../../components/MonthlyFilteringReport';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [selectedType, setSelectedType] = useState(null);
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [sessionId, setSessionId] = useState('');
  const [error, setError] = useState(null);

  const { data: types = [] } = useQuery({ queryKey: ['report-types'], queryFn: () => api.get('/reports/types') });
  const { data: history = [] } = useQuery({ queryKey: ['report-history'], queryFn: () => api.get('/reports/history') });

  const generate = useMutation({
    mutationFn: async () => {
      const token = localStorage.getItem('cg_token');
      const body = { type: selectedType.key };
      if (selectedType.params.includes('from'))       body.from       = from;
      if (selectedType.params.includes('to'))         body.to         = to;
      if (selectedType.params.includes('session_id')) body.session_id = sessionId.trim();
      const res = await fetch('/api/v1/reports/generate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error || `Failed (${res.status})`);
      }
      const blob = await res.blob();
      downloadBlob(blob, `${selectedType.key}.pdf`);
    },
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ['report-history'] }); },
    onError: (err) => setError(err.message),
  });

  const downloadPast = async (id, type) => {
    const token = localStorage.getItem('cg_token');
    const res = await fetch(`/api/v1/reports/${id}/download`, { headers: { Authorization: `Bearer ${token}` } });
    const blob = await res.blob();
    downloadBlob(blob, `${type}-${id}.pdf`);
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Reports">Makes a PDF of one part of the system. Each one stays below to download again.</PageHeader>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {types.map(t => (
          <button
            key={t.key}
            onClick={() => { setSelectedType(t); setError(null); }}
            className={`card p-4 text-left transition ${selectedType?.key === t.key ? 'ring-2 ring-primary-500' : 'hover:border-primary-300'}`}
          >
            <div className="font-semibold text-slate-800 text-sm">{t.label}</div>
            <div className="text-xs text-slate-500 mt-1">{t.description}</div>
          </button>
        ))}
      </div>

      {selectedType && (
        <div className="card p-4 mb-6 space-y-3">
          <div className="font-medium text-sm text-slate-700">{selectedType.label}</div>
          {selectedType.params.includes('from') && (
            <div className="flex max-sm:flex-wrap items-center gap-2">
              <input type="date" className="input text-xs" value={from} onChange={e => setFrom(e.target.value)} />
              <span className="text-slate-500 text-xs">to</span>
              <input type="date" className="input text-xs" value={to} onChange={e => setTo(e.target.value)} />
            </div>
          )}
          {selectedType.params.includes('session_id') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Session ID</label>
              <input
                type="text"
                className="input text-xs font-mono w-full"
                placeholder="Paste session UUID from TeachSession URL"
                value={sessionId}
                onChange={e => setSessionId(e.target.value)}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Find the session ID in the URL: /classpulse/sessions/<strong>&lt;id&gt;</strong>/teach
              </p>
            </div>
          )}
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button className="btn-primary" disabled={generate.isPending} onClick={() => generate.mutate()}>
            {generate.isPending ? 'Generating…' : 'Generate & Download PDF'}
          </button>
        </div>
      )}

      {can('reports.view') && <MonthlyFilteringReport />}

      <h2 className="font-semibold text-slate-900 mb-3">Recent Reports</h2>
      <div className="table-card table-stack">
        {!history.length ? (
          <div className="p-8 text-center text-slate-500 text-sm">No reports generated yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Generated</th>
                <th>By</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.id}>
                  <td className="text-slate-700">{types.find(t => t.key === h.report_type)?.label || h.report_type}</td>
                  <td data-label="Generated" className="text-slate-500">{new Date(h.generated_at).toLocaleString()}</td>
                  <td data-label="By" className="text-slate-500">{h.generated_by_name || '—'}</td>
                  <td className="text-right">
                    <button className="font-medium text-primary-700 hover:underline" onClick={() => downloadPast(h.id, h.report_type)}>
                      Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
