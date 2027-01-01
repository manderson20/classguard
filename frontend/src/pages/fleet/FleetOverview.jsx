import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCalendarClock, mdiLaptop, mdiMonitor, mdiSync, mdiTablet, mdiWifiOff } from '@mdi/js';
import api from '../../lib/api';
import PageHeader from '../../components/page/PageHeader';

const fmtTime = iso => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

function Card({ title, icon, to, value, bad, unit, children }) {
  return (
    <Link to={to} className="card p-4 sm:p-5 block hover:border-primary-600 transition-colors">
      <span className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Icon path={icon} size={0.75} className="text-slate-500" />{title}</span>
      <span className="block mt-2">
        <span className={`text-3xl font-bold ${bad && value > 0 ? 'text-red-700' : 'text-slate-900'}`}>{(value ?? 0).toLocaleString()}</span>
        <span className="text-sm text-slate-600"> {unit}</span>
      </span>
      <span className="block text-xs text-slate-500 mt-1">{children}</span>
    </Link>
  );
}

function SystemBar({ label, count, total }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-20 text-slate-600">{label}</span>
      <div className="flex-1 bg-slate-100 rounded-full h-2 overflow-hidden" aria-hidden="true">
        <div className="h-full rounded-full bg-primary-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-24 text-right text-slate-900 font-semibold">{count.toLocaleString()} <span className="text-slate-500 font-normal">({pct}%)</span></span>
    </div>
  );
}

export default function FleetOverview() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['fleet-summary'],
    queryFn: () => api.get('/fleet/summary'),
    staleTime: 60_000,
  });
  const { byOs = {}, total = 0, chromebooks: books = {}, apple = {}, offline, gaps, lastSync = {} } = data || {};
  const n = value => (value ?? 0).toLocaleString();

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Device Fleet">Overview of all managed devices across integrations</PageHeader>

      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
      {data && (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 mb-5">
            <Card title="Total Devices" icon={mdiLaptop} to="/fleet/devices" value={total} unit={total === 1 ? 'device' : 'devices'}>Across all sources</Card>
            <Card title="Chromebook AUP" icon={mdiMonitor} to="/fleet/chromebooks" value={books.expired} bad unit="expired">
              {n(books.expiringSoon)} expiring, {n(books.ok)} current, {n(books.unknown)} unknown
            </Card>
            <Card title="Apple OS Status" icon={mdiTablet} to="/fleet/apple" value={apple.updateAvailable} unit={apple.updateAvailable === 1 ? 'update available' : 'updates available'}>
              {n(apple.upToDate)} up to date, {n(apple.unknown)} unknown
            </Card>
            <Card title="Offline Devices" icon={mdiWifiOff} to="/fleet/offline" value={offline} unit="offline">Not seen for 30 days or more</Card>
            <Card title="Cross-Sync Gaps" icon={mdiSync} to="/fleet/cross-sync" value={gaps} unit="not in Snipe-IT">Found in Google Admin or Mosyle</Card>
            <Link to="/fleet/lifecycle" className="card p-4 sm:p-5 block hover:border-primary-600 transition-colors">
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Icon path={mdiCalendarClock} size={0.75} className="text-slate-500" />Lifecycle &amp; Warranty</span>
              <span className="block text-sm text-slate-600 mt-2">AUP and warranty dates across all platforms, for planning replacements</span>
            </Link>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <section className="card p-4 sm:p-5">
              <h2 className="font-semibold text-slate-900 mb-3">Device Breakdown by OS</h2>
              <div className="space-y-3">
                {Object.entries(byOs).sort((a, b) => b[1] - a[1]).map(([os, count]) => <SystemBar key={os} label={os} count={count} total={total} />)}
                {Object.keys(byOs).length === 0 && <p className="text-sm text-slate-500">No data yet. Run a sync first.</p>}
              </div>
            </section>
            <section className="card p-4 sm:p-5">
              <h2 className="font-semibold text-slate-900 mb-3">Last Sync Times</h2>
              <dl className="text-sm divide-y divide-slate-100">
                {[['Google Devices', lastSync.googleDevices], ['Mosyle', lastSync.mosyle], ['Snipe-IT', lastSync.snipeit]].map(([name, at]) => (
                  <div key={name} className="flex justify-between gap-4 py-2 first:pt-0">
                    <dt className="text-slate-600">{name}</dt><dd className="font-medium text-slate-900">{fmtTime(at)}</dd>
                  </div>
                ))}
              </dl>
              <Link to="/fleet/cross-sync" className="btn-secondary btn-sm mt-3">Go to Cross-System Sync</Link>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
