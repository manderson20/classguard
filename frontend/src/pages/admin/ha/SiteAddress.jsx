import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheck } from '@mdi/js';
import api from '../../../lib/api';
import { ask } from '../../../lib/ask';
import { useAuth } from '../../../contexts/AuthContext';
import Modal from '../../../components/Modal';
import EmptyRow from '../../../components/page/EmptyRow';
import { SectionHeader } from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';
import { Failed, Field } from './parts';

const KEY = ['site-address'];
const day = date => new Date(date).toLocaleDateString();

function Copy({ text }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  return <button type="button" onClick={copy} className="tap text-sm font-medium text-primary-700 hover:underline flex-shrink-0">{copied ? 'Copied!' : 'Copy'}</button>;
}
const Value = ({ label, children }) => (
  <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
    <div className="min-w-0">
      {label && <div className="text-xs text-slate-500">{label}</div>}
      <div className="font-mono text-sm text-slate-900 break-all">{children}</div>
    </div>
    <Copy text={children} />
  </div>
);

// One step: its number, or a check mark when it's done.
function Step({ number, title, done, later, status, children }) {
  return (
    <li className={`card p-5 flex gap-4 ${later ? 'opacity-60' : ''}`}>
      <span aria-hidden className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold ${done ? 'bg-green-100 text-green-800' : later ? 'bg-slate-100 text-slate-500' : 'bg-primary-700 text-white'}`}>
        {done ? <Icon path={mdiCheck} size={0.8} /> : number}
      </span>
      <div className="min-w-0 flex-1 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 min-h-8">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          <span className="text-sm">{status}</span>
        </div>
        {children}
      </div>
    </li>
  );
}
const Text = ({ children }) => <p className="text-sm text-slate-600 max-w-3xl">{children}</p>;

// A button that does one thing here and then reads the page again.
function useDo(path, method = 'post') {
  const qc = useQueryClient();
  return useMutation({ mutationFn: body => api[method](`/site-address/${path}`, body), onSettled: () => qc.invalidateQueries({ queryKey: KEY }) });
}

function DnsStep({ move, may }) {
  const { data: check, error, isFetching, refetch } = useQuery({ queryKey: [...KEY, 'check'], queryFn: () => api.get('/site-address/check'), refetchOnWindowFocus: false });
  const add = useDo('dns-record');
  const target = [...new Set((check?.views || []).flatMap(v => v.old))];
  const own = check?.own;
  return (
    <Step number={1} title="DNS Record" done={check?.ok}
      status={isFetching && !check ? <Status kind="wait">Checking</Status> : check && <Status kind={check.ok ? 'good' : 'warn'}>{check.ok ? 'Found' : 'Not Found Yet'}</Status>}>
      {!check?.ok && <Text>Make a record for <strong>{move.to}</strong> that leads to the same place as <strong>{move.from}</strong>{target.length ? <>: <span className="font-mono">{target.join(', ')}</span></> : ''}. Do it in every DNS where the current name is, inside school and on the internet.</Text>}
      {check?.views.map(v => (
        <div key={v.where} className="text-sm flex flex-wrap gap-x-3">
          <span className="w-32 text-slate-500">{v.where === 'inside' ? 'Inside School' : 'On the Internet'}</span>
          <Status kind={v.ok ? 'good' : v.old.length ? 'warn' : 'off'}>{v.new.length ? v.new.join(', ') : v.old.length ? 'No Record Yet' : 'Not Used'}</Status>
          {!v.ok && v.new.length > 0 && <span className="text-amber-700">The current name leads to {v.old.join(', ')}</span>}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {own && !own.exists && own.zone && may && <button type="button" className="btn-primary" disabled={add.isPending} onClick={() => add.mutate()}>Add It to ClassHawk&apos;s DNS</button>}
        <button type="button" className="btn-secondary" disabled={isFetching} onClick={() => refetch()}>{isFetching ? 'Checking…' : 'Check Again'}</button>
      </div>
      <Failed error={add.error || error} />
    </Step>
  );
}

function CertificateStep({ move, may, requesting }) {
  const get = useDo('certificate');
  const confirm = useDo('certificate/confirm');
  const busy = get.isPending || confirm.isPending || requesting;
  const error = get.error || confirm.error;
  return (
    <Step number={2} title="Certificate for Both Addresses" done={move.certificate}
      status={<Status kind={move.certificate ? 'good' : 'off'}>{move.certificate ? 'Ready' : 'Not Yet'}</Status>}>
      {!move.certificate && <Text>One free certificate with both names, for every server. The current one stays until it is there.</Text>}
      {!move.certificate && move.by_hand.some(k => k.startsWith('wifi_')) && (
        <Text>Wi-Fi sign-in uses this certificate, too. iPhones that joined by hand may ask once to trust it, now and when you remove the old address. NAS clients, their secrets and the UniFi profile stay the same.</Text>
      )}
      {!move.certificate && move.records.length > 0 && (
        <>
          <Text>Add {move.records.length === 1 ? 'this TXT record' : 'these TXT records'} to your public DNS. Then wait a few minutes.</Text>
          {move.records.map(r => (
            <div key={r.recordName} className="grid gap-2 lg:grid-cols-2"><Value label="Name">{r.recordName}</Value><Value label="Value">{r.recordValue}</Value></div>
          ))}
        </>
      )}
      {!move.certificate && may && (
        <div className="flex flex-wrap gap-2">
          {move.records.length > 0 && <button type="button" className="btn-primary" disabled={busy} onClick={() => confirm.mutate()}>{confirm.isPending ? 'Checking…' : 'I Added Them'}</button>}
          <button type="button" className={move.records.length ? 'btn-secondary' : 'btn-primary'} disabled={busy} onClick={() => get.mutate()}>
            {get.isPending ? 'Requesting…' : move.records.length ? 'Start Over' : move.provider === 'manual' ? 'Get the DNS Records' : 'Get Certificate'}
          </button>
        </div>
      )}
      {requesting && !get.isPending && !confirm.isPending && <Text>Still working on it. This can take a few minutes, and you can leave this page.</Text>}
      <Failed error={error || (!busy && !move.certificate && move.error ? { message: move.error } : null)} />
    </Step>
  );
}

function GoogleStep({ move, may }) {
  const done = !!move.done.google_sign_in;
  const tick = useDo('steps/google_sign_in', 'put');
  return (
    <Step number={3} title="Google Sign-In" done={done} status={<Status kind={done ? 'good' : 'off'}>{done ? 'Works' : 'Not Tried Yet'}</Status>}>
      {!done && (
        <>
          <Text>
            In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="text-primary-700 underline">Google Cloud</a>, open the web client ID that
            ClassHawk uses and add this under <strong>Authorized redirect URIs</strong>. Keep the old one. Then sign in with Google at the new address: this step is done by itself.
          </Text>
          <Value>{`https://${move.to}/auth/callback`}</Value>
          <div className="flex flex-wrap gap-2">
            {move.certificate && <a href={`https://${move.to}/login`} target="_blank" rel="noreferrer" className="btn-secondary">Open New Address</a>}
            {may && <button type="button" className="btn-secondary" disabled={tick.isPending} onClick={() => tick.mutate({ done: true })}>Mark as Done</button>}
          </div>
        </>
      )}
      <Failed error={tick.error} />
    </Step>
  );
}

function SwitchStep({ number, move, may }) {
  const change = useDo('switch');
  const back = useDo('back');
  const done = !!move.switched_at;
  const start = async (anyway) => {
    if (await ask({
      title: `Switch to ${move.to}?`,
      text: `${anyway ? 'ClassHawk could not reach the new address itself. Only go on if it opens in your own browser.\n\n' : ''}Links, emails and new installers use the new address from now on. Chrome moves over within a minute. ${move.from} keeps working, and you can go back.`,
      action: 'Switch', danger: !!anyway,
    })) change.mutate({ anyway: !!anyway });
  };
  const undo = async () => { if (await ask({ title: `Go back to ${move.from}?`, text: 'Links, emails and new installers use the old address again, and Chrome moves back. Both addresses keep working.', action: 'Go Back', danger: false })) back.mutate(); };
  return (
    <Step number={number} title="Switch to the New Address" done={done} later={!move.certificate}
      status={done ? <Status kind="good">Switched {day(move.switched_at)}</Status> : <Status kind="off">Not Yet</Status>}>
      <Text>{done ? `${move.from} still works, too.` : 'Links, emails, installers and Chrome start to use the new address. The old one keeps working, and you can go back.'}</Text>
      {may && move.certificate && (
        <div className="flex flex-wrap gap-2">
          {done ? <button type="button" className="btn-secondary" disabled={back.isPending} onClick={undo}>Go Back to the Old Address</button>
            : <button type="button" className="btn-primary" disabled={change.isPending} onClick={() => start(false)}>{change.isPending ? 'Checking…' : 'Switch'}</button>}
          {!done && change.error && <button type="button" className="btn-secondary" disabled={change.isPending} onClick={() => start(true)}>Switch Anyway</button>}
        </div>
      )}
      <Failed error={change.error || back.error} />
    </Step>
  );
}

const PLACES = {
  google_admin: ['Google Admin: Chrome Extension', move => (
    <>
      <Text>Under <strong>Apps &amp; extensions</strong>, change both. Until then, Chromebooks that you enroll later ask for the extension at the old address.</Text>
      <Value label="Installation URL">{`https://${move.to}/downloads/update.xml`}</Value>
      <Value label="Policy for extensions">{JSON.stringify({ serverUrl: { Value: `https://${move.to}` } })}</Value>
    </>
  )],
  mac_profile: ['Macs: Profile in Your MDM', () => <Text>Download the profile again from <Link to="/fleet/mac-app" className="text-primary-700 underline">Mac App</Link> and replace the one in Mosyle or your other MDM. Macs move over when they get it. If you installed by script, run the new script.</Text>],
  pc_installer: ['Windows and Linux: Installer', () => <Text>Download it again from <Link to="/fleet/pc-app" className="text-primary-700 underline">Windows &amp; Linux App</Link> and run it on each computer, over the app that is there.</Text>],
  wifi_profile: ['Wi-Fi With Certificates: Profile in Your MDM', () => <Text>Download the profile again from <Link to="/admin/radius" className="text-primary-700 underline">Network Access</Link> and replace the one in your MDM. Do it while both addresses work: the new one accepts both names.</Text>],
  wifi_password: ['Wi-Fi With a Password', move => <Text>In Wi-Fi settings in Google Admin, in your MDM or on a device where someone typed a <strong>Domain</strong> or server name, change it to {move.to}. Both names work until you remove the old address.</Text>],
  vpn_profile: ['VPN: Certificate Address', move => <><Text>Change the SCEP address in your MDM&apos;s VPN profile.</Text><Value>{`https://${move.to}/scep/`}</Value></>],
  student_cards: ['Printed Student Cards', () => <Text>Cards keep working on the My Lesson page. Only iPads that open a card with the Camera app need the old address. You can keep it until the cards end, or print new ones under <Link to="/admin/student-cards" className="text-primary-700 underline">Student Cards</Link>.</Text>],
};

function Place({ name, move, may }) {
  const [title, body] = PLACES[name];
  const tick = useDo(`steps/${name}`, 'put');
  const done = !!move.done[name];
  return (
    <div className="py-4 first:pt-0 last:pb-0 flex flex-col gap-3">
      <label className="flex items-center gap-3 font-medium text-slate-900 cursor-pointer w-fit">
        <input type="checkbox" className="w-4 h-4 rounded" checked={done} disabled={!may || tick.isPending} onChange={e => tick.mutate({ done: e.target.checked })} />{title}
      </label>
      {!done && <div className="sm:ml-7 flex flex-col gap-2">{body(move)}</div>}
      <Failed error={tick.error} />
    </div>
  );
}

const KINDS = { chromebook: 'Chromebooks', chrome: 'People in Chrome on Other Computers', mac: 'Macs', pc: 'Windows and Linux Computers', staff: 'Staff in a Browser', zabbix: 'Zabbix', card: 'Printed Cards' };
const ONE = { ...KINDS, chromebook: 'Chromebook', chrome: 'Chrome', mac: 'Mac', pc: 'Windows or Linux', staff: 'Browser' };

function Remaining({ move, onClose }) {
  const { data, error } = useQuery({ queryKey: [...KEY, 'remaining'], queryFn: () => api.get('/site-address/remaining') });
  return (
    <Modal title="Not Moved Yet" wide="full" onClose={onClose}>
      <Failed error={error} />
      <div className="table-card table-stack">
        <table className="w-full text-sm">
          <thead><tr><th>Name</th><th>Type</th><th>User</th><th>Last Seen</th></tr></thead>
          <tbody>
            {data?.length === 0 && <EmptyRow columns={4}>Everything has moved.</EmptyRow>}
            {data?.map(d => (
              <tr key={`${d.kind} ${d.who}`}>
                <td className="font-medium text-slate-900">{d.name || d.serial_number || d.who}{d.name && d.serial_number && <div className="text-xs font-normal text-slate-500">{d.serial_number}</div>}</td>
                <td data-label="Type">{ONE[d.kind]}</td>
                <td data-label="User">{d.person || '—'}</td>
                <td data-label="Last Seen">{new Date(d.seen_at).toLocaleString()}<div className="text-xs text-slate-500">{d.unseen ? 'Not seen since the change began' : `At ${move.from}`}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function DevicesStep({ number, move }) {
  const [open, setOpen] = useState(false);
  const rows = Object.entries(KINDS).filter(([kind]) => move.uses[kind]);
  const left = rows.reduce((n, [kind]) => n + move.uses[kind].old + move.uses[kind].unseen, 0);
  const done = !!move.switched_at && !left;
  return (
    <Step number={number} title="Devices and People" done={done} later={!move.switched_at} status={move.switched_at && <Status kind={done ? 'good' : 'wait'}>{done ? 'All Moved' : `${left} Left`}</Status>}>
      <Text>Which address each one used last.</Text>
      {rows.length > 0 && (
        <div className="table-card table-stack">
          <table className="w-full text-sm">
            <thead><tr><th>Type</th><th>New Address</th><th>Old Address</th><th>Not Seen Yet</th></tr></thead>
            <tbody>
              {rows.map(([kind, label]) => {
                const { moved, old, unseen } = move.uses[kind];
                const one = kind === 'zabbix' || kind === 'card'; // these count as one, so a number says nothing
                return (
                  <tr key={kind}>
                    <td className="font-medium text-slate-900">{label}</td>
                    <td data-label="New Address">{one ? (moved ? 'Yes' : '—') : moved}</td>
                    <td data-label="Old Address" className={old ? 'font-semibold text-amber-700' : ''}>{one ? (old ? 'Yes' : '—') : old}</td>
                    <td data-label="Not Seen Yet">{one ? '—' : unseen}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {left > 0 && <div><button type="button" className="btn-secondary" onClick={() => setOpen(true)}>Show What Is Left</button></div>}
      {open && <Remaining move={move} onClose={() => setOpen(false)} />}
    </Step>
  );
}

const TYPED = { dhcp: ['DHCP Option', '/admin/dhcp'], dhcpv6: ['DHCPv6 Option', '/admin/dhcpv6'], dns: ['DNS Record', '/admin/dns/records'] };

function RemoveStep({ number, move, may }) {
  const finish = useDo('finish');
  const uses = Object.values(move.uses);
  const old = uses.reduce((n, u) => n + u.old, 0), unseen = uses.reduce((n, u) => n + u.unseen, 0);
  const open = move.by_hand.filter(k => !move.done[k]).map(k => PLACES[k][0]);
  const typed = move.typed_in.length;
  const remove = async () => {
    const left = [
      old && `${old} still ${old === 1 ? 'uses' : 'use'} the old address.`,
      unseen && `${unseen} ${unseen === 1 ? "hasn't" : "haven't"} been seen since the change began.`,
      typed && `${typed} DHCP or DNS ${typed === 1 ? 'setting has' : 'settings have'} the old address.`,
      open.length && `Not checked off: ${open.join(', ')}.`,
    ].filter(Boolean);
    if (await ask({
      title: `Remove ${move.from}?`,
      text: `${left.length ? `${left.join('\n')}\n\n` : ''}Whatever still uses the old address loses its connection to ClassHawk. This can't be undone.`,
      action: 'Remove Old Address',
    })) finish.mutate(undefined, {
      // This page itself may be open at the address that is now gone.
      onSuccess: () => { if (window.location.hostname === move.from) window.location.href = `https://${move.to}/admin/ha/site-address`; },
    });
  };
  return (
    <Step number={number} title="Remove the Old Address" later={!move.switched_at}>
      <Text>There is no hurry. Wait until nothing uses it, for a few weeks if you can. Afterwards, you can delete its DNS record.</Text>
      {move.servers_on_old_name.length > 0 && <p className="text-sm text-amber-700">Keep the old DNS record: {move.servers_on_old_name.join(', ')} uses it to connect to your other servers.</p>}
      {move.switched_at && move.typed_in.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-amber-700">Change these first. Someone typed the old address there:</p>
          <ul className="flex flex-col gap-1 text-slate-700">
            {move.typed_in.map(t => (
              <li key={`${t.place} ${t.name} ${t.value}`} className="break-words"><Link to={TYPED[t.place][1]} className="tap text-primary-700 underline">{TYPED[t.place][0]}</Link>: {t.name}, {t.value}</li>
            ))}
          </ul>
        </div>
      )}
      {may && move.switched_at && <div><button type="button" className={typed || old || unseen || open.length ? 'btn-secondary' : 'btn-danger'} disabled={finish.isPending} onClick={remove}>{finish.isPending ? 'Removing…' : 'Remove Old Address'}</button></div>}
      <Failed error={finish.error} />
    </Step>
  );
}

function Move({ move, may, requesting }) {
  const cancel = useDo('cancel');
  const stop = async () => { if (await ask({ title: 'Cancel this change?', text: `${move.to} stops working. Nothing changes for ${move.from}.`, action: 'Cancel Change' })) cancel.mutate(); };
  const last = move.google ? 4 : 3;
  return (
    <>
      <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="grid sm:grid-cols-[auto_auto_auto] items-center gap-x-6 gap-y-3">
          <div><div className="text-xs text-slate-500">{move.switched_at ? 'Old Address, Still Works' : 'Current Address'}</div><div className="font-semibold text-slate-900 break-all">{move.from}</div></div>
          <span aria-hidden className="hidden sm:block text-slate-400">→</span>
          <div><div className="text-xs text-slate-500">New Address</div><div className="font-semibold text-slate-900 break-all">{move.to}</div></div>
        </div>
        {may && !move.switched_at && <button type="button" className="btn-secondary" disabled={cancel.isPending} onClick={stop}>Cancel Change</button>}
        <Failed error={cancel.error} />
      </div>
      <ol className="flex flex-col gap-4">
        <DnsStep move={move} may={may} />
        <CertificateStep move={move} may={may} requesting={requesting} />
        {move.google && <GoogleStep move={move} may={may} />}
        <SwitchStep number={last} move={move} may={may} />
        {move.by_hand.length > 0 && (
          <Step number={last + 1} title="Places Outside ClassHawk" later={!move.switched_at} done={move.by_hand.every(k => move.done[k])}
            status={<span className="text-slate-500">{move.by_hand.filter(k => move.done[k]).length} of {move.by_hand.length} done</span>}>
            <Text>{move.switched_at ? 'The old address is saved here, where ClassHawk can\'t change it. Check off each one.' : 'After the switch, you change the address here by hand:'}</Text>
            {move.switched_at ? <div className="divide-y divide-slate-200">{move.by_hand.map(k => <Place key={k} name={k} move={move} may={may} />)}</div>
              : <ul className="list-disc list-inside text-sm text-slate-600">{move.by_hand.map(k => <li key={k}>{PLACES[k][0]}</li>)}</ul>}
          </Step>
        )}
        <DevicesStep number={last + (move.by_hand.length ? 2 : 1)} move={move} />
        <RemoveStep number={last + (move.by_hand.length ? 3 : 2)} move={move} may={may} />
      </ol>
    </>
  );
}

function Start({ onClose }) {
  const [domain, setDomain] = useState('');
  const start = useDo('start');
  const go = e => { e.preventDefault(); start.mutate({ domain }, { onSuccess: onClose }); };
  return (
    <Modal title="Change Address" onClose={onClose}>
      <form onSubmit={go} className="flex flex-col gap-4">
        <Field label="New Address"><input className="input" autoFocus value={domain} onChange={e => setDomain(e.target.value)} placeholder="classhawk.example.org" /></Field>
        <p className="text-sm text-slate-600">Nothing changes for anyone yet. The next page leads you through each step, and the current address keeps working until you remove it.</p>
        <Failed error={start.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!domain.trim() || start.isPending}>{start.isPending ? 'Starting…' : 'Start'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function SiteAddress() {
  const may = useAuth().can('site_address.edit');
  const [starting, setStarting] = useState(false);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => api.get('/site-address'), refetchInterval: q => (q.state.data?.requesting ? 4000 : 15_000) });
  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="Site Address">The name that people and devices reach ClassHawk at.</SectionHeader>
      <Failed error={error} />
      {data && !data.move && (
        <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-slate-500">Current Address</div>
            <div className="text-lg font-semibold text-slate-900 break-all">{data.domain || 'Not Set Up'}</div>
            {data.last_move && <div className="text-sm text-slate-500 mt-1">Changed from {data.last_move.from} on {day(data.last_move.finished_at)}</div>}
          </div>
          {data.https ? may && <button type="button" className="btn-primary" onClick={() => setStarting(true)}>Change Address</button>
            : <Link to="/admin/ha/certificate" className="btn-secondary">Set Up a Certificate First</Link>}
        </div>
      )}
      {data?.move && <Move requesting={data.requesting} move={data.move} may={may} />}
      {starting && <Start onClose={() => setStarting(false)} />}
    </div>
  );
}
