const day = (at) => (at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never');

const tone = { good: 'text-green-700', bad: 'text-red-700 font-medium', warn: 'text-amber-800 font-medium', none: 'text-slate-500' };

function Row({ server }) {
  const u = server.os_updates;
  const cell = (kind, text) => <td className={`px-4 py-2 ${tone[kind]}`}>{text}</td>;
  return (
    <tr className="border-t border-slate-100">
      <td className="px-4 py-2 font-medium text-slate-800">
        {server.node_id}{u?.system && <span className="block text-xs font-normal text-slate-500">{u.system}</span>}
      </td>
      {!u ? (
        <td colSpan={4} className="px-4 py-2 text-slate-500">
          {server.reachable ? 'No report yet. The first one comes within an hour of an update.' : 'This server isn\'t answering.'}
        </td>
      ) : (
        <>
          {u.on === null ? cell('none', 'Can\'t tell') : u.on ? cell('good', 'On') : cell('bad', 'Off')}
          {cell('none', day(u.last_run))}
          {u.waiting === null ? cell('none', 'Can\'t tell') : cell('none', u.waiting)}
          {u.restart_since ? cell('warn', `Needed since ${day(u.restart_since)}`) : cell('good', 'Not needed')}
        </>
      )}
    </tr>
  );
}

// Whether each server installs Ubuntu's security updates by itself. ClassGuard
// only shows it.
export default function UbuntuUpdates({ servers }) {
  if (!servers) return null;
  const known = servers.filter(s => s.os_updates);
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-slate-700 mb-1">Ubuntu Security Updates</h2>
      <p className="text-sm text-slate-500 mb-3">Ubuntu installs these by itself when this is on. Updated every hour.</p>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              {['Server', 'Automatic Updates', 'Last Run', 'Waiting', 'Restart'].map(h => <th key={h} scope="col" className="px-4 py-2 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>{servers.map(s => <Row key={s.node_id} server={s} />)}</tbody>
        </table>
      </div>
      {known.some(s => s.os_updates.on === false) && (
        <p className="text-sm text-slate-600 mt-2">
          To turn them on, run this on the server that says Off:{' '}
          <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">sudo apt install unattended-upgrades &amp;&amp; sudo dpkg-reconfigure -plow unattended-upgrades</code>
        </p>
      )}
      {known.some(s => s.os_updates.restart_since && !s.os_updates.restarts) && (
        <p className="text-sm text-slate-600 mt-2">
          Some updates only work after a restart, and Ubuntu doesn&apos;t restart the server by itself. Restart one server at a time with{' '}
          <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">sudo reboot</code>, and wait until it is back before the next.
        </p>
      )}
    </section>
  );
}
