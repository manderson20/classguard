import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

const PATH = '/backup/sftp';
const when = (iso) => new Date(iso).toLocaleString();

// Copies of the scheduled backups on an SFTP server.
export default function SftpBackup({ scheduleOn }) {
  const qc = useQueryClient();
  const { data, error: loadError } = useQuery({ queryKey: ['sftp-backup'], queryFn: () => api.get(PATH), refetchInterval: 30_000 });
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  if (!data) return <p className="text-xs text-slate-500 mt-5">{loadError ? loadError.message : 'Loading…'}</p>;
  const form = { ...data, password: '', ...edits };
  const set = (key) => (e) => {
    setResult(null);
    setEdits({ ...edits, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  };

  async function run(name, work) {
    setBusy(name);
    setResult(null);
    try {
      setResult(await work());
    } catch (err) {
      setResult({ error: err.message });
    } finally {
      setBusy('');
      qc.invalidateQueries({ queryKey: ['sftp-backup'] });
    }
  }
  const store = async () => {
    const saved = await api.put(PATH, { ...edits, ...(edits.port !== undefined && { port: Number(edits.port) }), ...(edits.keep !== undefined && { keep: Number(edits.keep) }) });
    qc.setQueryData(['sftp-backup'], saved);
    setEdits({});
  };
  const check = (trust) => api.post(`${PATH}/check`, { trust });
  const field = (key, label, props) => (
    <div>
      <label className="label" htmlFor={`sftp-${key}`}>{label}</label>
      <input id={`sftp-${key}`} className="input text-sm" value={form[key]} onChange={set(key)} {...props} />
    </div>
  );
  const ready = form.host && form.user && (form.sign_in === 'key' || form.password || data.password_set);

  return (
    <section className="mt-6 pt-5 border-t border-slate-200">
      <h3 className="text-xs font-semibold text-slate-700 mb-1">Copies on an SFTP Server</h3>
      <p className="text-xs text-slate-500 mb-3">
        Sends each scheduled backup, and the screenshots made with it, to another computer such as a NAS. The files stay
        encrypted with the backup passphrase. Keep that passphrase somewhere else too: without it the copies can&apos;t be opened.
      </p>

      <label className="flex items-center gap-2 text-sm text-slate-700 mb-3">
        <input type="checkbox" checked={form.on} onChange={set('on')} /> Send copies
      </label>
      {data.restored && !form.on && (
        <p role="alert" className="text-xs text-amber-800 mb-3">
          Off since a backup was restored here. Turn it on if this server replaces the old one. If both stay in use, give this
          one a folder of its own first, or each deletes the other&apos;s copies.
        </p>
      )}
      {form.on && !scheduleOn && (
        <p className="text-xs text-amber-800 mb-3">Scheduled backups are off, so only backups made with Back Up Now are sent.</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg mb-3">
        {field('host', 'Server', { placeholder: 'backup.example.org', autoComplete: 'off' })}
        {field('port', 'Port', { type: 'number', min: 1, max: 65535 })}
        {field('user', 'User name', { autoComplete: 'off' })}
        {field('folder', 'Folder, only for ClassGuard')}
        <div>
          <label className="label" htmlFor="sftp-sign_in">Sign in with</label>
          <select id="sftp-sign_in" className="input text-sm" value={form.sign_in} onChange={set('sign_in')}>
            <option value="password">Password</option>
            <option value="key">Key made by ClassGuard</option>
          </select>
        </div>
        {form.sign_in === 'password' && field('password', 'Password', {
          type: 'password', autoComplete: 'new-password', placeholder: data.password_set ? 'Set. Leave blank to keep it' : '',
        })}
        {field('keep', 'Backups to keep there (0 = all)', { type: 'number', min: 0, max: 3650 })}
      </div>

      {form.sign_in === 'key' && (data.public_key ? (
        <div className="mb-3 max-w-2xl">
          <p className="text-xs text-slate-600 mb-1">Add this line to the account&apos;s <code>authorized_keys</code> on the SFTP server:</p>
          <code className="block text-xs bg-slate-50 border border-slate-200 rounded p-2 break-all select-all">{data.public_key}</code>
        </div>
      ) : <p className="text-xs text-slate-600 mb-3">Save to make the key. You then add it on the SFTP server.</p>)}

      <div className="flex flex-wrap gap-2 items-center mb-3">
        <button className="btn-primary text-sm" disabled={!!busy || !Object.keys(edits).length}
          onClick={() => run('save', async () => { await store(); return { saved: true }; })}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button className="btn-secondary text-sm" disabled={!!busy || !ready}
          onClick={() => run('check', async () => { if (Object.keys(edits).length) await store(); return check(); })}>
          {busy === 'check' ? 'Testing…' : Object.keys(edits).length ? 'Save and Test' : 'Test'}
        </button>
        {result?.saved && <span role="status" className="text-xs text-green-700">Saved.</span>}
        {result?.ok && <span role="status" className="text-xs text-green-700">It works. ClassGuard signed in, wrote a file and deleted it.</span>}
      </div>

      {result?.error && <p role="alert" className="text-xs text-red-700 mb-3">{result.error}</p>}
      {result?.fingerprint && (
        <div role="alert" className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 mb-3 max-w-2xl">
          <p className="font-medium mb-1">
            {result.changed ? 'This server has another key than the one you accepted. Was it reinstalled or replaced?' : 'Is this the right server?'}
          </p>
          <p>Its fingerprint is <code className="break-all">{result.fingerprint}</code></p>
          <p className="my-1">
            Compare it with the SFTP server&apos;s own settings, or run <code>ssh-keygen -lf</code> there on its host key.
            {result.changed && ' If nobody changed the server, don\'t accept it.'} Nothing has been sent yet.
          </p>
          <button className="btn-secondary text-sm mt-1" disabled={!!busy} onClick={() => run('check', () => check(result.fingerprint))}>
            Accept and Test
          </button>
        </div>
      )}

      {data.on && !data.fingerprint && !result && <p className="text-xs text-amber-800">Press Test and accept the server&apos;s key. Nothing is sent before that.</p>}
      {data.sending && <p className="text-xs text-slate-600">Sending now…</p>}
      {data.on && data.state.problem && !data.sending && (
        <p role="alert" className="text-xs text-red-700">
          Not sent at {when(data.state.tried_at)}: {data.state.problem}. ClassGuard tries again every hour.
        </p>
      )}
      {data.state.ok_at && <p className="text-xs text-slate-500">Last complete at {when(data.state.ok_at)}, newest {data.state.newest}.</p>}
    </section>
  );
}
