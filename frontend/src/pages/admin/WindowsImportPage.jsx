import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import PageHeader from '../../components/page/PageHeader';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import script from '../../assets/windows-export.ps1?raw';

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const selectable = (item) => !item.error && (item.state === 'new' || item.state === 'update');

const STATE = {
  new:    ['New', 'bg-blue-100 text-blue-700'],
  update: ['Imported before, will be replaced', 'bg-slate-100 text-slate-600'],
  on:     ['Already on, stays as it is', 'bg-green-100 text-green-700'],
  here:   ['Already in ClassGuard, stays as it is', 'bg-slate-100 text-slate-600'],
};

const PARTS = [
  { key: 'subnets', title: 'DHCP Networks', permission: 'dhcp.edit', describe: describeSubnet },
  { key: 'zones', title: 'DNS Zones', permission: 'dns_records.edit', describe: describeZone },
  { key: 'forwardZones', title: 'DNS Forward Zones', permission: 'network.edit', describe: f => [`Sent to ${f.servers.join(', ')}`] },
];

function leaseTime(seconds) {
  const [n, unit] = seconds % 86400 === 0 ? [seconds / 86400, 'day'] : seconds % 3600 === 0 ? [seconds / 3600, 'hour'] : [Math.round(seconds / 60), 'minute'];
  return count(n, unit);
}

function describeSubnet(s) {
  return [
    `${s.subnet}, gives out ${s.poolStart} to ${s.poolEnd}${s.excluded.length ? `, except ${s.excluded.join(', ')}` : ''}`,
    `Router ${s.gateway || 'not set'}. Addresses last ${leaseTime(s.leaseSeconds)}. DNS: ${s.dnsServers.join(', ') || 'your ClassGuard servers'}.`,
    `${count(s.reservations.length, 'reservation')}, ${count(s.leases.length, 'address', 'addresses')} in use, ${count(s.options.length, 'other option')}`,
  ];
}

function describeZone(z) {
  const types = {};
  for (const r of z.records) types[r.type] = (types[r.type] || 0) + 1;
  return [
    `${z.reverse ? 'Finds names by address. ' : ''}${count(z.records.length, 'record')}: ${Object.entries(types).map(([t, n]) => `${n} ${t}`).join(', ')}`,
    ...(z.registered ? [`${count(z.registered, 'record')} added by devices themselves`] : []),
  ];
}

const Box = ({ kind, children }) => (
  <div role={kind === 'bad' ? 'alert' : undefined} className={`rounded-lg border px-4 py-2.5 text-sm ${{
    bad: 'bg-red-50 border-red-200 text-red-700', warn: 'bg-amber-50 border-amber-200 text-amber-800',
    good: 'bg-green-50 border-green-200 text-green-800' }[kind]}`}>{children}</div>
);

function Script() {
  const [copied, setCopied] = useState(false);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([script], { type: 'text/plain' }));
    a.download = 'classguard-windows-export.ps1';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <section className="card p-5 mb-4">
      <h2 className="font-semibold text-slate-900">1. Save the setup of your Windows server</h2>
      <ol className="list-decimal ml-5 mt-2 space-y-1 text-sm text-slate-600">
        <li>On the Windows server, open PowerShell as administrator.</li>
        <li>Copy the script below, paste it there and press Enter. It only reads and changes nothing on the server.</li>
        <li>It saves one file on the desktop, named <code>classguard-</code> and the server’s name. Bring that file to this computer.</li>
      </ol>
      <p className="text-sm text-slate-600 mt-2">If DHCP and DNS run on different Windows servers, do this on each one and import the files one after the other.</p>
      <div className="flex gap-2 mt-3">
        {navigator.clipboard && (
          <button className="btn-primary text-sm" onClick={() => navigator.clipboard.writeText(script).then(() => setCopied(true), () => {})}>
            {copied ? 'Copied' : 'Copy Script'}
          </button>
        )}
        <button className="btn-secondary text-sm" onClick={download}>Download Script</button>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-primary-700 pointer-coarse:py-3">Show Script</summary>
        <pre className="mt-2 max-h-72 overflow-auto bg-slate-900 text-slate-100 rounded-lg p-3 text-xs">{script}</pre>
      </details>
    </section>
  );
}

function Item({ item, lines, checked, onToggle, canEdit }) {
  const [text, color] = STATE[item.state] || STATE.new;
  const open = canEdit && selectable(item);
  return (
    <li className="py-3">
      <label className={`flex items-start gap-3 ${open ? 'cursor-pointer' : ''}`}>
        <input type="checkbox" className="mt-1" checked={checked} disabled={!open} onChange={onToggle} />
        <span className="min-w-0 text-sm">
          <span className="font-medium text-slate-900 break-all">{item.label || item.name}</span>{' '}
          <span className={`ml-1 px-2 py-0.5 rounded text-xs font-medium ${color}`}>{text}</span>
          {item.onInWindows === false && <span className="ml-1 px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-600">Off in Windows</span>}
          {item.error
            ? <span className="block text-red-700 mt-0.5">{item.error}</span>
            : lines.map(l => <span key={l} className="block text-slate-600">{l}</span>)}
        </span>
      </label>
      {item.notes?.length > 0 && (
        <details className="ml-7 mt-1 text-sm">
          <summary className="cursor-pointer text-amber-700 pointer-coarse:py-3">{count(item.notes.length, 'thing')} to know</summary>
          <ul className="list-disc ml-5 mt-1 space-y-0.5 text-slate-600">{item.notes.map(n => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
    </li>
  );
}

function ConfirmTurnOn({ picked, onCancel, onConfirm }) {
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="turn-on" className="bg-white rounded-xl shadow-xl p-6 w-full max-w-lg">
        <h2 id="turn-on" className="text-lg font-bold text-slate-900 mb-3">Import and turn on?</h2>
        <ul className="list-disc ml-5 space-y-2 text-sm text-slate-600">
          {picked.subnets.length > 0 && <>
            <li>ClassGuard starts giving out addresses on {count(picked.subnets.length, 'network')}. Turn off the same networks in Windows now, so that two servers don’t answer.</li>
            <li>Your router must send DHCP requests from these networks to ClassGuard. The DHCP page shows the addresses.</li>
            <li>Addresses in use are copied as they were when the file was made. Use a file you saved just now.</li>
          </>}
          {picked.zones.length + picked.forwardZones.length > 0 && <li>Devices that use ClassGuard for DNS get these answers right away. Devices that use Windows notice nothing.</li>}
        </ul>
        <div className="flex justify-end gap-2 mt-5">
          <button className="btn-secondary text-sm" onClick={onCancel}>Cancel</button>
          <button className="btn-primary text-sm" onClick={onConfirm}>Import and Turn On</button>
        </div>
      </div>
    </div>
  );
}

function Done({ result, onAgain }) {
  const said = [
    result.subnets && count(result.subnets, 'DHCP network'),
    result.zones && count(result.zones, 'DNS zone'),
    result.forwardZones && count(result.forwardZones, 'DNS forward zone'),
  ].filter(Boolean).join(', ');
  return (
    <section className="card p-5 space-y-3">
      {said && (
        <Box kind="good">
          Imported {said}. {result.turnedOn ? 'They are on now.' : 'They are off, so nothing has changed for your devices.'}
          {result.leases > 0 && ` ${count(result.leases, 'address', 'addresses')} in use came along.`}
        </Box>
      )}
      {result.warnings.map(w => <Box key={w} kind="warn">{w}</Box>)}
      {!result.turnedOn && (
        <p className="text-sm text-slate-600">
          Look them over under <Link className="text-primary-700 underline" to="/admin/dhcp">DHCP</Link> and{' '}
          <Link className="text-primary-700 underline" to="/admin/dns/records">DNS Records</Link>. On the day you switch,
          save a new file in Windows, import it here and choose “Import and turn on”. That replaces what you imported today, including changes you made to it.
        </p>
      )}
      <button className="btn-secondary text-sm" onClick={onAgain}>Import Another File</button>
    </section>
  );
}

const NOTHING = { subnets: [], zones: [], forwardZones: [] };

export default function WindowsImportPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [choices, setChoices] = useState({ dns: 'classguard', dynamic: true });
  const [plan, setPlan] = useState(null);
  const [picked, setPicked] = useState(NOTHING);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);

  // A new file, or another choice: ask for the preview again.
  useEffect(() => {
    if (!file) return undefined;
    let current = true;
    setBusy('preview');
    setError('');
    api.post('/windows-import/preview', { file, ...choices }).then((p) => {
      if (!current) return;
      setPlan(p);
      setPicked(old => Object.fromEntries(PARTS.map(({ key, permission }) => [key, p[key]
        .filter(i => selectable(i) && can(permission))
        .filter(i => (old.file === file ? old[key].includes(i.key) : i.onInWindows !== false))
        .map(i => i.key)]).concat([['file', file]])));
    }, (e) => { if (current) { setPlan(null); setError(e.message); } })
      .finally(() => current && setBusy(''));
    return () => { current = false; };
  }, [file, choices]); // eslint-disable-line react-hooks/exhaustive-deps

  async function choose(chosen) {
    setResult(null);
    setPlan(null);
    setError('');
    try {
      setFile(JSON.parse((await chosen.text()).replace(/^\uFEFF/, '')));
    } catch {
      setFile(null);
      setError('This is not a file from the ClassGuard script for Windows.');
    }
  }

  async function send(turnOn) {
    setConfirming(false);
    setBusy('import');
    setError('');
    try {
      const { subnets, zones, forwardZones } = picked;
      setResult(await api.post('/windows-import', { file, ...choices, subnets, zones, forwardZones, turn_on: turnOn }));
      setPlan(null);
      setFile(null);
      qc.invalidateQueries({ queryKey: ['dhcp-subnets'] });
      qc.invalidateQueries({ queryKey: ['dns-zones'] });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const toggle = (part, key) => setPicked(p => ({
    ...p, [part]: p[part].includes(key) ? p[part].filter(k => k !== key) : [...p[part], key] }));
  const total = PARTS.reduce((n, { key }) => n + picked[key].length, 0);
  const registered = plan?.zones.some(z => z.registered);

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Windows Import">
        Brings the DHCP networks and DNS zones of a Windows server to ClassGuard. You see everything first, and nothing is on until you turn it on.
      </PageHeader>

      {result ? <Done result={result} onAgain={() => setResult(null)} /> : <>
        {!plan && <Script />}

        <section className="card p-5 mb-4">
          <h2 className="font-semibold text-slate-900">2. Choose the file</h2>
          <div className="flex items-center gap-3 mt-3">
            <button className={`${plan ? 'btn-secondary' : 'btn-primary'} text-sm`} onClick={() => input.current.click()} disabled={!!busy}>
              {plan ? 'Choose Another File' : 'Choose File'}
            </button>
            <input ref={input} type="file" accept=".json,application/json" className="hidden" aria-label="File from the Windows server"
              onChange={(e) => { if (e.target.files[0]) choose(e.target.files[0]); e.target.value = ''; }} />
            <span className="text-sm text-slate-600">
              {busy === 'preview' && !plan ? 'Reading…' : plan && `${plan.computer}${plan.created ? `, saved ${new Date(plan.created).toLocaleString()}` : ''}`}
            </span>
          </div>
          {error && !plan && <div className="mt-3"><Box kind="bad">{error}</Box></div>}
        </section>

        {plan && (
          <section className="card p-5 mb-4">
            <h2 className="font-semibold text-slate-900">3. Choose what to import</h2>
            {plan.notes.length > 0 && (
              <ul className="list-disc ml-5 mt-2 space-y-1 text-sm text-slate-600">{plan.notes.map(n => <li key={n}>{n}</li>)}</ul>
            )}
            {plan.hidden && <p className="mt-2 text-sm text-slate-600">The file has more in it that your role can’t import.</p>}

            {plan.subnets.length > 0 && (
              <label className="flex flex-wrap items-center gap-2 mt-4 text-sm text-slate-700">
                DNS Servers That Devices Get
                <select className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white" value={choices.dns} disabled={!!busy}
                  onChange={e => setChoices(c => ({ ...c, dns: e.target.value }))}>
                  <option value="classguard">Your ClassGuard Servers</option>
                  <option value="windows">The Ones in Windows Now</option>
                </select>
              </label>
            )}
            {registered && (
              <label className="flex items-center gap-2 mt-3 text-sm text-slate-700">
                <input type="checkbox" checked={choices.dynamic} disabled={!!busy} onChange={e => setChoices(c => ({ ...c, dynamic: e.target.checked }))} />
                Include DNS records that devices added themselves. ClassGuard doesn’t update them when an address changes.
              </label>
            )}

            {PARTS.filter(p => plan[p.key].length).map(({ key, title, permission, describe }) => (
              <div key={key} className="mt-5">
                <h3 className="text-sm font-semibold text-slate-700">{title}</h3>
                <ul className="divide-y divide-slate-100">
                  {plan[key].map(item => (
                    <Item key={item.key} item={item} lines={item.error ? [] : describe(item)} canEdit={can(permission) && !busy}
                      checked={picked[key].includes(item.key)} onToggle={() => toggle(key, item.key)} />
                  ))}
                </ul>
              </div>
            ))}

            <div className="mt-4 space-y-3">
              {plan.keaProblem && <Box kind="warn">{plan.keaProblem} You can still import them switched off.</Box>}
              {error && <Box kind="bad">{error}</Box>}
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary text-sm" disabled={!total || !!busy} onClick={() => send(false)}>
                  {busy === 'import' ? 'Importing…' : `Import ${total || ''} Switched Off`}
                </button>
                <button className="btn-secondary text-sm" disabled={!total || !!busy} onClick={() => setConfirming(true)}>Import and Turn On…</button>
              </div>
            </div>
          </section>
        )}
      </>}
      {confirming && <ConfirmTurnOn picked={picked} onCancel={() => setConfirming(false)} onConfirm={() => send(true)} />}
    </div>
  );
}
