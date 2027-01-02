import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiDownloadOutline } from '@mdi/js';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import { downloadFile } from '../../lib/download';
import { useAuth } from '../../contexts/AuthContext';
import EmailAlerts, { EmailProblem } from '../../components/admin/EmailAlerts';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const when = time => new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const NOTICES = '/staff-filter/notices';

function Warning({ children }) {
  return (
    <p className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
      <Icon path={mdiAlertOutline} size={0.8} className="flex-shrink-0" /><span>{children}</span>
    </p>
  );
}

function useFilter(mutationFn, onDone) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSuccess: (data) => { qc.setQueryData(['staff-filter'], data); onDone?.(); } });
}

// --- Filter -------------------------------------------------------------------------
function Categories({ categories, mayEdit }) {
  const save = useFilter(list => api.put('/staff-filter/categories', { categories: list }));
  const chosen = categories.filter(c => c.blocked).map(c => c.slug);
  const change = (slug, on) => save.mutate(on ? [...chosen, slug] : chosen.filter(s => s !== slug));
  return (
    <section className="card p-4 sm:p-5">
      <h2 className="font-bold text-slate-900 mb-1">Blocked Categories</h2>
      <p className="text-sm text-slate-500 mb-3">Everything else stays open for staff.</p>
      {save.error && <p role="alert" className="text-sm text-red-700 mb-3">{save.error.message}</p>}
      <div className="grid sm:grid-cols-2 gap-x-4">
        {categories.map(c => (
          <label key={c.slug} className="flex items-center gap-2 py-1 pointer-coarse:min-h-11 text-sm text-slate-800">
            <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={c.blocked} disabled={!mayEdit || c.always || save.isPending} onChange={e => change(c.slug, e.target.checked)} />
            <span>{c.name}{c.always && <span className="text-slate-500"> (Always)</span>}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

function Sites({ sites, mayEdit }) {
  const [domain, setDomain] = useState('');
  const [action, setAction] = useState('block');
  const add    = useFilter(() => api.post('/staff-filter/sites', { domain, action }), () => setDomain(''));
  const remove = useFilter(id => api.delete(`/staff-filter/sites/${id}`));
  const error  = add.error || remove.error;
  return (
    <section className="card p-4 sm:p-5">
      <h2 className="font-bold text-slate-900 mb-1">Sites</h2>
      <p className="text-sm text-slate-500 mb-3">Block or open a site for all staff, whatever its category.</p>
      {mayEdit && (
        <form className="flex flex-wrap gap-2 mb-3" onSubmit={e => { e.preventDefault(); add.mutate(); }}>
          <input className="input flex-1 min-w-48 w-auto!" aria-label="Site" placeholder="example.org" value={domain} onChange={e => setDomain(e.target.value)} />
          <select className="input w-auto!" aria-label="Block or Open" value={action} onChange={e => setAction(e.target.value)}>
            <option value="block">Block</option>
            <option value="allow">Keep Open</option>
          </select>
          <button className="btn-primary" disabled={!domain.trim() || add.isPending}>Add</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-700 mb-3">{error.message}</p>}
      {!sites.length ? <p className="text-sm text-slate-500 py-2">No sites yet.</p> : (
        <ul className="divide-y divide-slate-100">
          {sites.map(s => (
            <li key={s.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-slate-900 break-all">{s.host}</span>
                <span className="block text-xs text-slate-500">Added by {s.created_by_name || 'a removed account'}, {new Date(s.created_at).toLocaleDateString([], { dateStyle: 'medium' })}</span>
              </span>
              <span className="flex items-center gap-3 flex-shrink-0">
                {s.action === 'block' ? <Status kind="bad">Blocked</Status> : <Status kind="good">Open</Status>}
                {mayEdit && <RowMenu label={s.host} items={[{ label: 'Remove', danger: true, onClick: () => remove.mutate(s.id) }]} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FilterTab({ data, mayEdit }) {
  const turn = useFilter(on => api.post(`/staff-filter/turn-${on ? 'on' : 'off'}`));
  const change = async () => {
    const question = data.on
      ? { title: 'Turn off the staff filter?', text: 'Staff can then open every site in Chrome away from school.', action: 'Turn Off' }
      : { title: 'Turn on the staff filter?', text: 'Tell staff first. They may see a block page on school computers at home, and they can ask for a site from there.', action: 'Turn On', danger: false };
    if (await ask(question)) turn.mutate(!data.on);
  };
  return (
    <>
      {data.passive && <Warning>Passive Mode is on, so nothing is blocked for staff either.</Warning>}
      {!data.knows_school && <Warning>IP Address Management has no school networks, so ClassHawk can’t tell who is away. The filter also works at school until you add them.</Warning>}
      <section className="card p-4 sm:p-5 mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-bold text-slate-900">Filter Staff Away From School</h2>
          <p className="text-sm text-slate-500">In Chrome, on school computers. {data.on
            ? `Blocked ${data.blocked_30_days.toLocaleString()} ${data.blocked_30_days === 1 ? 'page' : 'pages'} in the last 30 days.` : 'Staff can open every site there now.'}</p>
          {turn.error && <p role="alert" className="text-sm text-red-700 mt-1">{turn.error.message}</p>}
        </div>
        <div className="flex items-center gap-4">
          {data.on ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}
          {mayEdit && <button type="button" className={data.on ? 'btn-secondary' : 'btn-primary'} disabled={turn.isPending} onClick={change}>{data.on ? 'Turn Off' : 'Turn On'}</button>}
        </div>
      </section>
      <div className="grid lg:grid-cols-2 gap-5 items-start">
        <Categories categories={data.categories} mayEdit={mayEdit} />
        <Sites sites={data.sites} mayEdit={mayEdit} />
      </div>
      <p className="text-sm text-slate-500 mt-4">The filter counts blocked pages per day, without names or sites. It doesn’t save what staff open.</p>
    </>
  );
}

// --- School computers ------------------------------------------------------------------
function ComputersTab({ ready }) {
  const save = (system, name) => downloadFile(`/staff-filter/school-computer/${system}`, name).catch(err => tell(err.message));
  const row = (title, text, button) => (
    <li className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 max-w-2xl"><h3 className="font-semibold text-slate-900">{title}</h3><p className="text-sm text-slate-600">{text}</p></div>
      {button}
    </li>
  );
  const button = (system, name) => (
    <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={!ready} onClick={() => save(system, name)}>
      <Icon path={mdiDownloadOutline} size={0.7} />Download
    </button>
  );
  return (
    <>
      <p className="text-sm text-slate-600 mb-4">Staff may also sign in on a computer of their own. The filter skips every computer that isn’t known to be the school’s.</p>
      {!ready && <Warning>The Chrome extension isn’t ready yet, so the files can’t be made. Look under Integrations &gt; Chrome Extension.</Warning>}
      <ul className="card divide-y divide-slate-100">
        {row('Chromebooks', 'Nothing to do. Managed Chromebooks are recognized.', <Status kind="good">Automatic</Status>)}
        {row('Macs', 'Send this profile to the school’s staff Macs with your device management, such as Mosyle.', button('mac', 'ClassHawk_School_Computer.mobileconfig'))}
        {row('Windows PCs', 'Add this registry file to the school’s staff PCs, as an administrator or with Group Policy.', button('windows', 'ClassHawk_School_Computer.reg'))}
      </ul>
    </>
  );
}

// --- Requests ---------------------------------------------------------------------------
const DURATIONS = [['1h', '1 Hour'], ['4h', '4 Hours'], ['today', 'The Rest of Today'], ['7d', '7 Days']];

function AnswerModal({ request, status, onClose, onDone }) {
  const open = status === 'approved';
  const [duration, setDuration] = useState('4h');
  const [message, setMessage]   = useState('');
  const save = useMutation({
    mutationFn: () => api.patch(`/staff-filter/requests/${request.id}`, { status, message, ...(open && { duration }) }),
    onSuccess:  () => { onDone(); onClose(); },
  });
  return (
    <Modal title={open ? 'Open This Site' : 'Deny This Request'} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className={open ? 'btn-primary' : 'btn-danger'} disabled={save.isPending} onClick={() => save.mutate()}>{open ? 'Open Site' : 'Deny Request'}</button>
    </>}>
      <p className="text-sm text-slate-600">
        <span className="font-semibold text-slate-900 break-all">{request.host}</span> {open ? `opens only for ${request.name}, whatever its category.` : `stays blocked for ${request.name}.`}
      </p>
      {open && <>
        <label className="label mt-4" htmlFor="staff-duration">For How Long</label>
        <select id="staff-duration" className="input" value={duration} onChange={e => setDuration(e.target.value)}>
          {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </>}
      <label className="label mt-4" htmlFor="staff-message">Message (Optional)</label>
      <textarea id="staff-message" className="input resize-none" rows={2} maxLength={500} placeholder="They see this with your answer" value={message} onChange={e => setMessage(e.target.value)} />
      {save.error && <p role="alert" className="text-sm text-red-700 mt-3">{save.error.message}</p>}
    </Modal>
  );
}

const EMPTY = { pending: 'No requests are waiting.', open: 'No sites are open for a staff member.', answered: 'No requests were answered yet.' };
function State({ r }) {
  if (r.status === 'pending') return <Status kind="wait">Waiting</Status>;
  if (r.status === 'denied') return <Status kind="bad">Denied</Status>;
  return r.is_open ? <Status kind="good">Open</Status> : <Status kind="off">Ended</Status>;
}

function RequestsTab({ mayEdit }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const [page, setPage]     = useState(1);
  const [answering, setAnswering] = useState(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['staff-filter', 'requests', status, page], queryFn: () => api.get(`/staff-filter/requests?status=${status}&page=${page}`), refetchInterval: 30_000,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['staff-filter', 'requests'] });
    qc.invalidateQueries({ queryKey: ['staff-filter', 'waiting-count'] });
  };
  const close = useMutation({ mutationFn: id => api.delete(`/staff-filter/requests/${id}/open`), onSettled: refresh });
  const rows = data?.requests || [];
  const more = data && data.total > page * data.page_size;
  return (
    <>
      <EmailProblem url={NOTICES} />
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Choice label="Requests" options={[['pending', 'Waiting'], ['open', 'Open Now'], ['answered', 'Answered']]} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
        <EmailAlerts url={NOTICES} permission="staff_unblock.edit">The email doesn’t say who asked or for which site.</EmailAlerts>
      </div>
      {(error || close.error) && <p role="alert" className="text-sm text-red-700 mb-3">{(error || close.error).message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Site</th><th>Who Asked</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!rows.length && !error && <EmptyRow loading={isLoading} columns={5}>{EMPTY[status]}</EmptyRow>}
            {rows.map(r => (
              <tr key={r.id}>
                <td className="font-semibold text-slate-900 break-all">{r.host}</td>
                <td data-label="Who Asked">{r.name}<span className="block text-xs text-slate-500">{when(r.requested_at)}</span></td>
                <td data-label="Reason" className="break-words">{r.reason || 'None given'}</td>
                <td data-label="Status">
                  <State r={r} />
                  {r.status !== 'pending' && <span className="block text-xs text-slate-500">{r.is_open ? `Until ${when(r.open_until)}` : when(r.reviewed_at)}, by {r.reviewed_by_name || 'a removed account'}</span>}
                </td>
                <td className="text-right">
                  {mayEdit && r.status === 'pending' && (
                    <span className="inline-flex gap-2">
                      <button type="button" className="btn-secondary" onClick={() => setAnswering({ request: r, status: 'denied' })}>Deny</button>
                      <button type="button" className="btn-primary" onClick={() => setAnswering({ request: r, status: 'approved' })}>Open…</button>
                    </span>
                  )}
                  {mayEdit && r.is_open && <button type="button" className="btn-secondary" disabled={close.isPending} onClick={() => close.mutate(r.id)}>Close Now</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(page > 1 || more) && (
        <div className="flex justify-end gap-2 mt-3">
          <button type="button" className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          <button type="button" className="btn-secondary" disabled={!more} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
      {answering && <AnswerModal {...answering} onClose={() => setAnswering(null)} onDone={refresh} />}
    </>
  );
}

export default function StaffFilterPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const seesFilter = can('staff_filter.view');
  const tabs = [
    ...(seesFilter ? [['filter', 'Filter']] : []),
    ...(can('staff_unblock.view') ? [['requests', 'Requests']] : []),
    ...(seesFilter ? [['computers', 'School Computers']] : []),
  ];
  const tab = tabs.some(([key]) => key === params.get('tab')) ? params.get('tab') : tabs[0][0];
  const { data, error } = useQuery({ queryKey: ['staff-filter'], queryFn: () => api.get('/staff-filter'), enabled: seesFilter });
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Staff Filter">
        What staff can’t open in Chrome on school computers away from school. At school, the network filter does this.
      </PageHeader>
      <Tabs tabs={tabs} value={tab} onChange={key => setParams({ tab: key })} />
      {tab === 'requests' ? <RequestsTab mayEdit={can('staff_unblock.edit')} />
        : error ? <p role="alert" className="text-sm text-red-700">{error.message}</p>
        : !data ? <p className="text-sm text-slate-500">Loading…</p>
        : tab === 'filter' ? <FilterTab data={data} mayEdit={can('staff_filter.edit')} />
        : <ComputersTab ready={data.has_extension} />}
    </div>
  );
}
