import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import Status from '../../components/page/Status';

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`;
}
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const distance = (m) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
const mapUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`;
const nameOf = (mac) => mac.computer_name || mac.serial_number;

const STATUS = {
  granted:      ['good', 'On'],
  denied:       ['bad', 'Off'],
  not_asked:    ['warn', 'Not Turned On Yet'],
  services_off: ['bad', 'Location Services Off'],
};
export function LocationBadge({ value }) {
  const [kind, text] = STATUS[value] || ['off', 'Needs a Newer App'];
  return <Status kind={kind}>{text}</Status>;
}

// Why there may be no location to show, in the order worth checking.
function noPlaceReason(mac, mode) {
  if (!mac.location_status) return "This Mac's ClassGuard app is too old to report its location. It updates by itself when the Mac is online.";
  if (mac.location_status === 'services_off') return 'Location Services is turned off for this whole Mac, so it can\'t report where it is.';
  if (mac.location_status !== 'granted') return 'Location isn\'t turned on for ClassGuard on this Mac, so it can\'t report where it is. The address it last connected from may still help.';
  if (!mac.report_id && mode === 'lost') return 'Macs only report where they are after you mark them lost.';
  return 'Nothing yet. It reports the next time it is online with someone signed in.';
}

function Place({ place }) {
  return (
    <>
      <a className="text-blue-600 hover:underline" href={mapUrl(place)} target="_blank" rel="noopener noreferrer">
        {place.latitude.toFixed(5)}, {place.longitude.toFixed(5)}
      </a>
      <span className="text-slate-500"> within about {distance(place.accuracy_m)}</span>
    </>
  );
}

function MacDetails({ serial, mode, onBack }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(null);
  const { data: mac, error } = useQuery({
    queryKey: ['lost-macs', serial],
    queryFn: () => api.get(`/mac-location/${encodeURIComponent(serial)}`),
    refetchInterval: 60_000,
  });
  const change = useMutation({
    mutationFn: (action) => {
      const path = `/mac-location/${encodeURIComponent(serial)}`;
      if (action === 'erase') return api.delete(`${path}/places`);
      return api.post(`${path}/${action}`, action === 'lost' ? { note } : {});
    },
    onSuccess: () => { setConfirm(null); setNote(''); qc.invalidateQueries({ queryKey: ['lost-macs'] }); },
  });

  const back = <button className="text-sm text-slate-500 hover:text-slate-700" onClick={onBack}>← All Macs</button>;
  if (!mac) return <div className="card p-5 space-y-3">{back}<p className="text-sm text-slate-500">{error ? error.message : 'Loading…'}</p></div>;
  const [latest, ...earlier] = mac.places;

  return (
    <div className="card p-5 space-y-5">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-900">
            {nameOf(mac)} {mac.report_id && <span className="badge-red ml-1">Lost</span>}
          </h2>
          <p className="text-sm text-slate-500">{mac.serial_number}{mac.assigned_user && ` · ${mac.assigned_user}`}</p>
        </div>
        {mac.report_id && can('mac_location.edit') && (
          <button className="btn-primary" disabled={change.isPending} onClick={() => change.mutate('found')}>Mark found</button>
        )}
      </div>

      {mac.report_id && (
        <div className="text-sm text-slate-600">
          <p>Marked lost {when(mac.lost_at)} by {mac.lost_by}. It reports about every 5 minutes while it's online.</p>
          {mac.note && <p className="mt-1 whitespace-pre-wrap">{mac.note}</p>}
        </div>
      )}

      <div>
        <h3 className="text-sm font-semibold text-slate-800 mb-1">Last place</h3>
        {latest ? (
          <p className="text-sm"><Place place={latest} /> <span className="text-slate-500">· {when(latest.measured_at)} ({timeAgo(latest.measured_at)})</span></p>
        ) : (
          <p className="text-sm text-slate-600">{noPlaceReason(mac, mode)}</p>
        )}
        {latest && mac.location_status !== 'granted' && (
          <p className="text-sm text-amber-700 mt-1">Location has since been turned off on this Mac, so this won't update.</p>
        )}
        <p className="text-sm text-slate-500 mt-1">
          {mac.online ? 'Online now' : `Last online ${when(mac.last_seen_at)}`}
          {mac.last_ip && <> from <span className="font-mono">{mac.last_ip.replace('::ffff:', '')}</span></>}
          {mac.console_user && `, signed in as ${mac.console_user}`}.
        </p>
        {latest && <p className="text-xs text-slate-500 mt-1">Opening the map sends the place to Google Maps.</p>}
      </div>

      {earlier.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-slate-800 mb-1">Earlier places</h3>
          <ul className="text-sm divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {earlier.map(p => (
              <li key={p.id} className="py-1.5 flex flex-wrap justify-between gap-x-4">
                <span><Place place={p} /></span><span className="text-slate-500">{when(p.measured_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {mac.places.length > 0 && (
        <p className="text-xs text-slate-500">
          Places from while a Mac was lost are erased {mac.keep_days} days after it's marked found.
          {can('mac_location.delete') && confirm !== 'erase' && (
            <> <button className="text-red-600 hover:underline" onClick={() => setConfirm('erase')}>Erase now</button></>
          )}
        </p>
      )}
      {confirm === 'erase' && (
        <div className="bg-amber-50 border border-amber-200 rounded p-3 space-y-2">
          <p className="text-sm text-amber-800">Erase every saved place for this Mac? This can't be undone.</p>
          <div className="flex gap-3">
            <button className="btn-primary text-sm" disabled={change.isPending} onClick={() => change.mutate('erase')}>Erase</button>
            <button className="text-sm text-slate-500" onClick={() => setConfirm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {!mac.report_id && can('mac_location.edit') && (
        <form className="border-t border-slate-100 pt-4 space-y-2" onSubmit={e => { e.preventDefault(); change.mutate('lost'); }}>
          <label className="label" htmlFor="lost-note">Is this Mac lost?</label>
          <input
            id="lost-note" className="input w-full" maxLength={500} value={note} onChange={e => setNote(e.target.value)}
            placeholder="Note for staff, such as when it was last seen (optional)"
          />
          <p className="text-xs text-slate-500">
            It starts reporting where it is about every 5 minutes, and its ClassGuard menu says it is marked lost. This doesn't lock the Mac. To lock it, use your MDM.
          </p>
          <button className="btn-primary" disabled={change.isPending}>Mark lost</button>
        </form>
      )}
      {change.isError && <p className="text-sm text-red-600" role="alert">{change.error.message}</p>}

      {mac.views.length > 0 && (
        <div className="border-t border-slate-100 pt-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-1">Who looked</h3>
          <ul className="text-sm text-slate-600">
            {mac.views.map(v => <li key={v.created_at}>{v.name} · {when(v.created_at)}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function LostMacs() {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const { data, error } = useQuery({
    queryKey: ['lost-macs'], queryFn: () => api.get('/mac-location'), refetchInterval: 60_000,
  });
  if (error) return <p className="text-sm text-red-600" role="alert">{error.message}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (selected) return <MacDetails serial={selected} mode={data.mode} onBack={() => setSelected(null)} />;

  const needle = search.trim().toLowerCase();
  const matches = data.macs.filter(m =>
    [m.computer_name, m.serial_number, m.assigned_user, m.console_user].some(v => v?.toLowerCase().includes(needle)));
  // Lost Macs come first from the server. Without a search, the rest is only a list to scroll.
  const shown = matches.slice(0, 50);

  return (
    <div className="space-y-4">
      <p className="text-slate-500 text-sm">
        {data.mode === 'always'
          ? 'Every Mac with the ClassGuard app reports where it is, and only its latest place is kept until you mark it lost.'
          : 'Macs with the ClassGuard app report where they are only after you mark them lost.'}
        {' '}Opening a Mac shows its place, and ClassGuard records who looked.
      </p>
      {data.macs.length === 0 ? (
        <p className="card p-5 text-sm text-slate-600">No Macs yet. They appear here after ClassGuard for Mac is installed on them (Device Fleet &gt; Mac App).</p>
      ) : (
        <>
          <input
            className="input w-full" aria-label="Search Macs" placeholder="Search by name, serial number or person…"
            value={search} onChange={e => setSearch(e.target.value)}
          />
          <div className="card divide-y divide-slate-100">
            {shown.map(m => (
              <button
                key={m.serial_number} onClick={() => setSelected(m.serial_number)}
                className="w-full text-left px-4 py-3 hover:bg-slate-50 flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  <span className="block font-medium text-sm text-slate-800">
                    {nameOf(m)} {m.report_id && <span className="badge-red ml-1">Lost</span>}
                  </span>
                  <span className="block text-xs text-slate-500">{m.serial_number}{m.assigned_user && ` · ${m.assigned_user}`}</span>
                </span>
                <span className="text-xs text-slate-500 text-right">
                  <span className="block">Location <LocationBadge value={m.location_status} /></span>
                  <span className="block mt-1">
                    {m.located_at ? `Located ${timeAgo(m.located_at)}` : m.online ? 'Online' : `Online ${timeAgo(m.last_seen_at)}`}
                  </span>
                </span>
              </button>
            ))}
            {shown.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">No Mac matches.</p>}
          </div>
          {matches.length > shown.length && <p className="text-xs text-slate-500">Showing 50 of {matches.length}. Search to narrow it down.</p>}
        </>
      )}
    </div>
  );
}
