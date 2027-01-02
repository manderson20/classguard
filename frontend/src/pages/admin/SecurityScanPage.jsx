import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';

const SEVERITY = { critical: ['bad', 'Critical'], high: ['bad', 'High'], moderate: ['warn', 'Moderate'], low: ['info', 'Low'] };

function StatCard({ label, value, accent }) {
  return (
    <div className="card p-4">
      <div className={`text-2xl font-bold ${accent || 'text-slate-800'}`}>{value}</div>
      <div className="text-xs text-slate-500 mt-0.5">{label}</div>
    </div>
  );
}

export default function SecurityScanPage() {
  const qc = useQueryClient();
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['security-scan-latest'],
    queryFn:  () => api.get('/security/scan/latest'),
  });

  const runScan = useMutation({
    mutationFn: () => api.post('/security/scan/run', {}),
    onSuccess:  () => { setError(''); qc.invalidateQueries({ queryKey: ['security-scan-latest'] }); },
    onError:    (err) => setError(err.message),
  });

  const scan     = data?.scan;
  const findings = data?.findings || [];
  const summary  = scan?.summary || {};

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Security Scan"
        actions={<button className="btn-primary" onClick={() => runScan.mutate()} disabled={runScan.isPending}>{runScan.isPending ? 'Scanning…' : 'Run Scan Now'}</button>}>
        Known security problems in the software packages the server uses. Runs every night.
      </PageHeader>

      {error && <div className="card p-4 text-red-600 text-sm mb-4">Error: {error}</div>}

      {isLoading ? (
        <div className="text-slate-500 text-sm">Loading…</div>
      ) : !scan ? (
        <div className="card p-8 text-center text-slate-500 text-sm">No scan yet. Click "Run Scan Now", or wait for tonight's scan at 5:30 AM.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-6">
            <StatCard label="Total Findings" value={summary.total ?? 0} />
            <StatCard label="High" value={summary.bySeverity?.high ?? 0} accent="text-red-700" />
            <StatCard label="Moderate" value={summary.bySeverity?.moderate ?? 0} accent="text-amber-700" />
            <StatCard label="Low" value={summary.bySeverity?.low ?? 0} accent="text-slate-700" />
            <StatCard label="CISA KEV Matches" value={summary.kevCount ?? 0} accent={summary.kevCount > 0 ? 'text-red-700' : 'text-green-700'} />
          </div>

          <p className="text-xs text-slate-500 mb-4">
            Last scanned {new Date(scan.started_at).toLocaleString()}
            {scan.status === 'failed' && <span className="text-red-600 ml-2">Scan failed: {scan.error}</span>}
          </p>

          <div className="table-card table-stack">
            {findings.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <div className="font-medium">No known vulnerabilities found</div>
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Package</th>
                    <th>Severity</th>
                    <th>Issue</th>
                    <th>CVE / GHSA</th>
                    <th>Fix</th>
                  </tr>
                </thead>
                <tbody>
                  {findings.map(f => (
                    <tr key={f.id}>
                      <td className="font-mono text-xs text-slate-700">{f.package_name}</td>
                      <td data-label="Severity">
                        <div className="flex items-center gap-1.5">
                          <Status kind={SEVERITY[f.severity]?.[0] || 'info'}>{SEVERITY[f.severity]?.[1] || f.severity}</Status>
                          {f.is_kev && (
                            <span className="text-xs font-bold text-red-700" title={`CISA KEV: action required by ${f.kev_due_date}`}>
                              KEV
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Issue" className="max-w-md">
                        <a href={f.url} target="_blank" rel="noreferrer" className="hover:underline hover:text-primary-600">
                          {f.title}
                        </a>
                      </td>
                      <td data-label="CVE / GHSA" className="text-xs text-slate-500 font-mono whitespace-nowrap">
                        {f.cve_id || f.ghsa_id || '—'}
                      </td>
                      <td data-label="Fix">
                        {f.fix_available_version ? (
                          <span className="text-green-600 font-medium">{f.fix_available_version}</span>
                        ) : (
                          <span className="text-slate-500">no fix yet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
