import { useEffect, useState } from 'react';

// The part of a restore that is about the server's own keys. What they are and
// which ones are used is decided in backend/src/services/restoredKeys.js.
const KEYS = {
  JWT_SECRET: {
    name: 'Sign-in key',
    missing: 'Everyone has to sign in again, and a few sealed values, such as sign-ins to other services, may have to be entered again.',
  },
  EXTENSION_SIGNING_KEY: {
    name: 'Chrome extension key',
    missing: 'The extension gets another ID. Change it in Google Admin, or Chromebooks keep the old extension without updates.',
  },
};
const nameOf = (key) => KEYS[key]?.name || key;
const list = (keys) => keys.map(k => nameOf(k).replace('Sign-in', 'sign-in')).join(' and the ');

function Missing({ keys }) {
  return (
    <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-900 space-y-1">
      <p className="font-semibold">This backup has no {list(keys).replace(' and the ', ' and no ')}.</p>
      <p>It was made by someone who isn't a super admin, by an older version, or on a server without that key. This server keeps its own.</p>
      {keys.map(k => KEYS[k] && <p key={k}>{KEYS[k].missing}</p>)}
      <p>If you have a scheduled backup, or one a super admin made, use that instead.</p>
    </div>
  );
}

// Before the restore: what the file holds and what happens to this server's keys.
export function BackupKeys({ preview, replaceExtension, onReplaceExtension }) {
  const has = preview.envKeys || [];
  const missing = Object.keys(KEYS).filter(k => !has.includes(k));
  const { extension_in_use: inUse, other_servers: others } = preview.server || {};
  const asks = inUse && !others && has.includes('EXTENSION_SIGNING_KEY');
  return (
    <>
      {missing.length > 0 && <Missing keys={missing} />}
      {has.length > 0 && !others && (
        <p className="text-xs text-slate-600">
          The backup has the {list(has)}. {asks ? 'You choose below which extension key this server uses.' : 'They replace the ones of this server.'} It
          restarts for about a minute.
        </p>
      )}
      {has.length > 0 && others && (
        <p role="alert" className="text-xs text-amber-800">
          This server is in a cluster, so it keeps its own keys. To get the keys from the backup, restore it on a new server
          that isn't in a cluster.
        </p>
      )}
      {asks && (
        <fieldset className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 space-y-1.5">
          <legend className="sr-only">Chrome Extension Key</legend>
          <p className="font-semibold">Chromebooks already use the extension of this server.</p>
          <label className="flex items-start gap-2">
            <input type="radio" name="extension-key" checked={!replaceExtension} onChange={() => onReplaceExtension(false)} />
            <span>Keep this server's extension key</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="extension-key" checked={replaceExtension} onChange={() => onReplaceExtension(true)} />
            <span>Use the key from the backup. Chromebooks that use this server's extension now stop getting updates until the ID in Google Admin is changed.</span>
          </label>
        </fieldset>
      )}
    </>
  );
}

// After the restore: the restart, which happens by itself.
export function RestoreFinish({ keys }) {
  const [status, setStatus] = useState({ state: 'working' });
  useEffect(() => {
    if (status.state !== 'working') return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/v1/backup/restore-status', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: keys.ticket }),
        });
        if (res.ok) setStatus(await res.json());
      } catch { /* restarting */ }
    }, 3000);
    return () => clearInterval(timer);
  }, [status.state, keys.ticket]);

  return (
    <div className="space-y-3 mb-3">
      {keys.missing.length > 0 && <Missing keys={keys.missing} />}
      {keys.kept.map(k => <p key={k.key} className="text-xs text-amber-800">{nameOf(k.key)}: {k.why} This server keeps its own.</p>)}
      <div role="status" className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-sm text-slate-700">
        {status.state === 'working' && (
          <>
            <p>{keys.used.length > 0 ? 'Putting the keys from the backup in place and restarting.' : 'Restarting.'} This takes a minute or two. You don't have to do anything.</p>
            <p className="text-xs text-slate-500 mt-1">
              The server may also get its web certificate back. If this page stops loading, open ClassGuard at its usual address
              and sign in with an account from the backup.
            </p>
          </>
        )}
        {status.state === 'done' && (
          <p>Done. Now <a href="/login" className="text-primary-700 hover:underline">sign in</a> with an account from the backup.</p>
        )}
        {status.state === 'failed' && (
          <p className="text-red-700">The data is restored, but not the keys. {status.error} To retry, sign in with an account from the backup and restore the same file again.</p>
        )}
      </div>
    </div>
  );
}
