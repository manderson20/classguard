import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import InstructionsLink from '../../components/InstructionsLink';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';
import { AupStatus, DeviceName } from './parts';

const GOOGLE_STATUS = { ACTIVE: ['good', 'Active'], DISABLED: ['warn', 'Disabled'], DEPROVISIONED: ['off', 'Deprovisioned'] };

const DEPROVISION_REASONS = [
  { value: 'retiring_device',             label: 'Retiring Device (End of Life)'   },
  { value: 'different_model_replacement', label: 'Replacing with Different Model'  },
  { value: 'upgrade_transfer',            label: 'Upgrade or Transfer'             },
  { value: 'other',                       label: 'Other'                           },
];

const SHOWN = {
  '':       () => true,
  expired:  d => d.aupStatus === 'expired',
  expiring: d => d.aupStatus === 'expiring',
  ok:       d => d.aupStatus === 'ok',
  unknown:  d => d.aupStatus === 'unknown',
  license:  d => d.requiresLicense,
};

const fmtMonth = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const things = n => `${n.toLocaleString()} Chromebook${n === 1 ? '' : 's'}`;

const ACTIONS = {
  disable: {
    verb: 'Disable', busy: 'Disabling…', done: 'Disabled', key: 'disabled', style: 'btn-danger',
    text: one => `Students won't be able to sign in to ${one ? 'this device' : 'these devices'}. You can enable ${one ? 'it' : 'them'} again under Disabled.`,
  },
  reenable: {
    verb: 'Re-Enable', busy: 'Re-enabling…', done: 'Re-enabled', key: 'reenabled', style: 'btn-primary',
    text: one => `${one ? 'This device' : 'These devices'} will be re-activated in Google Admin. Students will be able to sign in again immediately.`,
  },
  deprovision: {
    verb: 'Deprovision', busy: 'Deprovisioning…', done: 'Deprovisioned', key: 'deprovisioned', style: 'btn-danger',
  },
};

// Asks before it changes the chosen Chromebooks, then says how it went.
function ActionModal({ action, ids, onDone, onClose }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState(DEPROVISION_REASONS[0].value);
  const [count] = useState(ids.length);
  const { verb, busy, done, key, style, text } = ACTIONS[action];
  const change = useMutation({
    mutationFn: () => api.post(`/fleet/chromebooks/${action}`, { deviceIds: ids, ...(action === 'deprovision' && { reason }) }),
    onSuccess: () => {
      onDone();
      qc.invalidateQueries({ queryKey: ['fleet-chromebooks'] });
      qc.invalidateQueries({ queryKey: ['fleet-summary'] });
    },
  });
  const result = change.data;

  return (
    <Modal title={`${verb} ${things(count)}?`} onClose={onClose} footer={result ? (
      <button type="button" className="btn-primary" onClick={onClose}>Close</button>
    ) : (
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={change.isPending}>Cancel</button>
        <button type="button" className={style} onClick={() => change.mutate()} disabled={change.isPending}>{change.isPending ? busy : verb}</button>
      </>
    )}>
      {result ? (
        <div className="text-sm text-slate-700" role="status">
          <p>{done}: {result[key]}</p>
          {result.errors?.length > 0 && (
            <ul className="list-disc pl-5 mt-2 space-y-1 text-red-700">{result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          )}
        </div>
      ) : action === 'deprovision' ? (
        <div className="space-y-4 text-sm text-slate-700">
          <p><strong className="text-red-700">This can&apos;t be undone from ClassGuard.</strong> It removes {count === 1 ? 'this device' : 'these devices'} from Google Admin and frees the license. Each device has to be wiped and enrolled again.</p>
          <label className="block">
            <span className="label">Deprovision Reason</span>
            <select className="input" value={reason} onChange={e => setReason(e.target.value)}>
              {DEPROVISION_REASONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        </div>
      ) : <p className="text-sm text-slate-700">{text(count === 1)}</p>}
      {change.isError && <p role="alert" className="text-sm text-red-600 mt-3">{change.error.message}</p>}
    </Modal>
  );
}

export default function FleetChromebooks() {
  const { can } = useAuth();
  const mayEdit = can('device_fleet.edit');
  const [show, setShow]         = useState('');
  const [google, setGoogle]     = useState('');
  const [selected, setSelected] = useState([]);
  const [action, setAction]     = useState(null);

  const { data: all = [], isLoading, error } = useQuery({
    queryKey: ['fleet-chromebooks'],
    queryFn:  () => api.get('/fleet/chromebooks'),
    staleTime: 30_000,
  });
  const inGoogle = google ? all.filter(d => d.googleStatus === google) : all;
  const devices  = inGoogle.filter(SHOWN[show]);
  const count    = key => inGoogle.filter(SHOWN[key]).length;
  const license  = count('license');
  const choices  = [['', 'All'], ['expired', 'Expired'], ['expiring', 'Expiring Soon'], ['ok', 'Current'], ['unknown', 'Unknown'],
    ...(license || show === 'license' ? [['license', 'Needs License Verification']] : [])];

  // In the Disabled list you choose devices to turn on again or deprovision, and elsewhere active ones to disable.
  const selectable = d => mayEdit && d.googleDeviceId && google !== 'DEPROVISIONED'
    && (google === 'DISABLED' ? d.googleStatus === 'DISABLED' : d.googleStatus === 'ACTIVE' || !d.googleStatus);
  const ids = devices.filter(selectable).map(d => d.googleDeviceId);
  const allTicked = ids.length > 0 && ids.every(id => selected.includes(id));
  const tickAll = () => setSelected(allTicked ? [] : ids);
  const pick = (set, value) => { set(value); setSelected([]); };

  let hint = null;
  if (show === 'license') {
    hint = <>These dates need an upgrade license and extended support. Without both, {license === 1 ? 'the device' : 'the devices'} may be out of support already. <a className="text-primary-700 hover:underline" href="https://support.google.com/chrome/a/answer/6220366" target="_blank" rel="noopener noreferrer">Learn More</a></>;
  } else if (google === 'DEPROVISIONED') {
    hint = 'To bring a device back, wipe it and enroll it again. It shows here as Active after the next Google Admin sync.';
  } else if (google === 'DISABLED') {
    hint = 'Select disabled devices to re-enable them, or to deprovision them and free the Chrome Education Upgrade license for good.';
  } else if (show === 'expired') {
    hint = 'These devices are past their update date. Select them to disable them. Disabled devices can be deprovisioned.';
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Chromebooks">
        {things(all.length)}. Live from Google dates are exact. Model Estimate dates are approximate until you run a Google Admin sync. <InstructionsLink to="device-fleet" />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <Choice label="Update date (AUP)" options={choices.map(([key, text]) => [key, `${text} (${count(key).toLocaleString()})`])} value={show} onChange={v => pick(setShow, v)} />
        <select className="input w-full! sm:w-52!" aria-label="Status in Google Admin" value={google} onChange={e => pick(setGoogle, e.target.value)}>
          <option value="">All Google Statuses</option>
          {Object.entries(GOOGLE_STATUS).map(([key, [, text]]) => <option key={key} value={key}>{text}</option>)}
        </select>
      </div>
      {hint && <p className="text-sm text-slate-600 mb-4">{hint}</p>}

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      {ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 min-h-9 text-sm text-slate-700">
          <label className="flex items-center gap-2 py-1.5"><input type="checkbox" checked={allTicked} onChange={tickAll} />Select All ({ids.length.toLocaleString()})</label>
          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{selected.length.toLocaleString()} selected</span>
              {google === 'DISABLED' ? (
                <>
                  <button type="button" className="btn-primary btn-sm" onClick={() => setAction('reenable')}>Re-Enable</button>
                  {can('device_fleet.delete') && <button type="button" className="btn-danger btn-sm" onClick={() => setAction('deprovision')}>Deprovision</button>}
                </>
              ) : <button type="button" className="btn-danger btn-sm" onClick={() => setAction('disable')}>Disable</button>}
            </div>
          )}
        </div>
      )}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{mayEdit && <th className="w-8"><span className="sr-only">Select</span></th>}<th>Device</th><th>Model</th><th>AUP Status</th><th>Admin Status</th><th>Assigned</th><th>Asset Tag</th></tr>
          </thead>
          <tbody>
            {(isLoading || devices.length === 0) && !error && <EmptyRow columns={7} loading={isLoading}>No Chromebooks in this category.</EmptyRow>}
            {devices.map(d => {
              const [kind, text] = GOOGLE_STATUS[d.googleStatus || 'ACTIVE'] || ['off', d.googleStatus];
              return (
                <tr key={d.serialNumber} className="relative">
                  {mayEdit && (
                    <td className="max-md:absolute! max-md:right-4 max-md:top-3">
                      {selectable(d) && (
                        <input type="checkbox" aria-label={`Select ${d.deviceName || d.serialNumber}`} checked={selected.includes(d.googleDeviceId)}
                          onChange={e => setSelected(e.target.checked ? [...selected, d.googleDeviceId] : selected.filter(id => id !== d.googleDeviceId))} />
                      )}
                    </td>
                  )}
                  <td className="max-md:pr-10!"><DeviceName device={d} /></td>
                  <td>{d.deviceModel || '—'}{d.osVersion && <span className="block text-xs text-slate-500">ChromeOS {d.osVersion}</span>}</td>
                  <td>
                    <AupStatus status={d.aupStatus} />
                    {d.aupDate && <span className="block text-xs text-slate-500">{fmtMonth(d.aupDate)}, {d.aupSource === 'google_admin' ? 'Live from Google' : 'Model Estimate'}</span>}
                    {d.requiresLicense && <span className="block text-xs text-amber-700" title="This date needs a Chrome Education or Enterprise Upgrade license and extended support turned on in Google Admin.">License Required</span>}
                  </td>
                  <td><Status kind={kind}>{text}</Status></td>
                  <td data-label="Assigned" className="break-all">{d.assignedEmail || '—'}</td>
                  <td data-label="Asset Tag">{d.assetTag || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {action && <ActionModal action={action} ids={selected} onDone={() => setSelected([])} onClose={() => setAction(null)} />}
    </div>
  );
}
