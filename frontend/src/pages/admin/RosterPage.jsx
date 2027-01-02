import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import Modal from '../../components/Modal';
import PageActions from '../../components/page/PageActions';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const INPUT = 'input';

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="font-normal text-slate-500 ml-1">({hint})</span>}</span>
      {children}
    </label>
  );
}

function StatCard({ label, value }) {
  return (
    <div className="card p-4">
      <div className="text-2xl font-bold text-slate-900">{value}</div>
      <div className="text-xs text-slate-500 mt-1">{label}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------
function OverviewTab({ status }) {
  const c = status?.counts || {};
  const classroom = status?.classroom || {};
  const sources   = status?.oneroster?.sources || [];

  return (
    <div className="flex flex-col gap-5">
      {/* Counts */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Google Classroom Classes" value={c.classroom_classes||0}/>
        <StatCard label="OneRoster Classes"         value={c.oneroster_classes||0}/>
        <StatCard label="Total Enrollments"         value={(parseInt(c.classroom_enrollments||0)+parseInt(c.oneroster_enrollments||0)).toLocaleString()}/>
        <StatCard label="Synced Users"              value={(parseInt(c.google_users||0)+parseInt(c.oneroster_users||0)).toLocaleString()}/>
      </div>

      {/* Source summary cards */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Google Classroom */}
        <div className={`bg-white border rounded-xl p-5 shadow-sm ${classroom.configured?'border-slate-200':'border-amber-200 bg-amber-50/30'}`}>
          <div className="flex items-center gap-3 mb-3">
            <div>
              <div className="font-semibold text-slate-900">Google Classroom</div>
              <div className="text-xs text-slate-500">
                {classroom.configured ? 'Service Account Configured' : 'Not Configured'}
              </div>
            </div>
          </div>
          {classroom.last_sync && (
            <div className="text-xs text-slate-500 mb-2">Last sync: {new Date(classroom.last_sync).toLocaleString()}</div>
          )}
          {classroom.last_error && <div className="text-xs text-red-500 mb-2">{classroom.last_error}</div>}
          <div className="text-xs text-slate-500 space-y-0.5">
            <div>{c.classroom_classes||0} classes · {c.classroom_enrollments||0} enrollments</div>
          </div>
        </div>

        {/* OneRoster */}
        <div className="card p-5">
          <div className="flex items-center gap-3 mb-3">
            <div>
              <div className="font-semibold text-slate-900">OneRoster / SIS</div>
              <div className="text-xs text-slate-500">{sources.length} source{sources.length!==1?'s':''} configured</div>
            </div>
          </div>
          <div className="space-y-1">
            {sources.map(s=>(
              <div key={s.id} className="flex items-center gap-2 text-xs">
                <Status kind={s.is_active ? 'good' : 'off'}>{s.is_active ? 'On' : 'Off'}</Status>
                <span className="font-medium text-slate-700">{s.name}</span>
                {s.last_error && <span className="text-red-600 min-w-0 break-words">{s.last_error}</span>}
                {s.last_sync && !s.last_error && <span className="text-slate-500">{new Date(s.last_sync).toLocaleDateString()}</span>}
              </div>
            ))}
            {!sources.length && <p className="text-xs text-slate-500">No SIS sources yet. Add one on the OneRoster tab.</p>}
          </div>
        </div>
      </div>

      {/* Setup guide */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-5">
        <h3 className="font-semibold text-slate-800 mb-1 text-sm">How Roster Sync Works</h3>
        <p className="text-xs text-slate-600 mb-3">Sync each source once with <strong>Sync Now</strong>. After that it updates every night at 1:00 in the school&apos;s time zone. Students who left a class are taken out of it too, except the ones a teacher added by hand.</p>
        <div className="grid md:grid-cols-2 gap-4 text-sm text-slate-600">
          <div>
            <div className="font-medium text-slate-800 mb-1">Google Classroom</div>
            <ol className="space-y-1 list-decimal list-inside text-xs">
              <li>Set up a Google service account with domain-wide delegation</li>
              <li>Grant <code className="bg-slate-200 px-1 rounded break-all">classroom.courses.readonly</code> + <code className="bg-slate-200 px-1 rounded">classroom.rosters.readonly</code></li>
              <li>Enter it under <strong>Integrations &gt; Google Workspace &gt; Service Account</strong></li>
              <li>Click <strong>Sync Now</strong>. Classes and rosters are made by themselves.</li>
            </ol>
          </div>
          <div>
            <div className="font-medium text-slate-800 mb-1">Infinite Campus / OneRoster SIS</div>
            <ol className="space-y-1 list-decimal list-inside text-xs">
              <li>In Infinite Campus: System Admin › Data Integrations › Campus API › OneRoster</li>
              <li>Create an API Key Pair (client ID + secret)</li>
              <li>Add the source in the OneRoster tab with your base URL</li>
              <li>Typical IC URL: <code className="bg-slate-200 px-1 rounded break-all">https://campus.district.k12.xx/api/oneroster/v1p1</code></li>
              <li>Click <strong>Test Connection</strong>, then <strong>Sync Now</strong></li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Google Classroom tab
// ---------------------------------------------------------------------------
function ClassroomTab() {
  const qc = useQueryClient();
  const [syncing, setSyncing] = useState(false);

  const { data: status = {} } = useQuery({
    queryKey: ['classroom-status'],
    queryFn:  () => api.get('/roster/classroom/status'),
    refetchInterval: 30_000,
  });

  const sync = async () => {
    setSyncing(true);
    try { await api.post('/roster/sync/classroom'); }
    finally { setTimeout(()=>{ setSyncing(false); qc.invalidateQueries({queryKey:['classroom-status']}); }, 2000); }
  };

  const mapped = status.mapped_courses || [];

  return (
    <div className="flex flex-col gap-4">
      <PageActions>
        <button onClick={sync} disabled={!status.configured||syncing} className="btn-primary">{syncing?'Syncing…':'Sync Now'}</button>
      </PageActions>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <Status kind={status.configured ? 'good' : 'warn'}>{status.configured ? 'Service Account Configured' : 'Not Configured'}</Status>
        {status.last_sync && <span className="text-slate-500">Last sync: {new Date(status.last_sync).toLocaleString()}</span>}
      </div>

      {!status.configured && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
          Google Classroom sync needs a Google service account. Add it under <strong>Integrations &gt; Google Workspace &gt; Service Account</strong>.
        </div>
      )}

      {status.last_error && <p className="text-sm text-red-600">Problem in the last sync: {status.last_error}</p>}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <StatCard label="Classes Synced"   value={status.counts?.classes||0}/>
        <StatCard label="Enrollments"      value={status.counts?.enrollments||0}/>
        <StatCard label="Teachers/Students" value={status.counts?.users||0}/>
      </div>

      {/* Course map */}
      {mapped.length > 0 && (
        <div className="table-card table-stack">
          <table>
            <thead>
              <tr>{['Classroom Course','ClassGuard Class','Teacher','Last Sync'].map(h=><th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {mapped.map(m=>(
                <tr key={m.classroom_course_id}>
                  <td className="text-xs font-mono text-slate-500">{m.classroom_course_id}</td>
                  <td data-label="ClassGuard Class" className="font-medium text-slate-800">{m.class_name||'—'}</td>
                  <td data-label="Teacher" className="text-slate-500">{m.teacher_email||'—'}</td>
                  <td data-label="Last Sync" className="text-slate-500">{m.last_sync?new Date(m.last_sync).toLocaleString():'—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// OneRoster tab
// ---------------------------------------------------------------------------
const EMPTY_SOURCE = { name:'', base_url:'', client_id:'', client_secret:'', school_year:'', org_filter:'', verify_ssl:true };

function OneRosterTab() {
  const qc = useQueryClient();
  const [modal, setModal]   = useState(null);
  const [form, setForm]     = useState(EMPTY_SOURCE);
  const [testing, setTest]  = useState(null);
  const [testRes, setTestRes] = useState({});
  const [syncing, setSyncing] = useState(null);

  const { data: sources=[] } = useQuery({
    queryKey: ['oneroster-sources'],
    queryFn:  () => api.get('/roster/oneroster/sources'),
    refetchInterval: 15_000,
  });

  const add = useMutation({
    mutationFn: () => api.post('/roster/oneroster/sources', form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['oneroster-sources']}); setModal(null); },
  });

  const upd = useMutation({
    mutationFn: () => api.put(`/roster/oneroster/sources/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['oneroster-sources']}); setModal(null); },
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/roster/oneroster/sources/${id}`),
    onSuccess: () => qc.invalidateQueries({queryKey:['oneroster-sources']}),
  });

  const test = async (id) => {
    setTest(id);
    try {
      const r = await api.post(`/roster/oneroster/sources/${id}/test`);
      setTestRes(p=>({...p,[id]:{ok:true,orgs:r.orgs}}));
    } catch(e) {
      setTestRes(p=>({...p,[id]:{ok:false,error:e.message}}));
    }
    setTest(null);
  };

  const sync = async (id) => {
    setSyncing(id);
    try {
      await api.post(`/roster/sync/oneroster/${id}`);
      qc.invalidateQueries({queryKey:['oneroster-sources']});
    } catch(e) { tell('Sync failed', e.message); }
    setTimeout(()=>setSyncing(null), 2000);
  };

  const syncAll = async () => {
    try { await api.post('/roster/sync/oneroster-all'); }
    catch(e) { tell('Sync failed', e.message); }
  };

  const f = (k, v) => setForm(p => ({...p, [k]: v}));

  const sourceForm = (
    <div className="flex flex-col gap-3">
      <Field label="Source Name" hint="e.g. Infinite Campus">
        <input className={INPUT} value={form.name} onChange={e=>f('name',e.target.value)} placeholder="Infinite Campus"/>
      </Field>
      <Field label="OneRoster Base URL" hint="no trailing slash">
        <input className={INPUT} value={form.base_url} onChange={e=>f('base_url',e.target.value)}
          placeholder="https://campus.district.k12.us/api/oneroster/v1p1"/>
      </Field>
      <Field label="OAuth2 Client ID">
        <input className={INPUT} value={form.client_id} onChange={e=>f('client_id',e.target.value)}/>
      </Field>
      <Field label="OAuth2 Client Secret">
        <input type="password" className={INPUT} value={form.client_secret} onChange={e=>f('client_secret',e.target.value)}/>
      </Field>
      <Field label="School Year" hint="optional filter, e.g. 2025-2026">
        <input className={INPUT} value={form.school_year} onChange={e=>f('school_year',e.target.value)} placeholder="2025-2026"/>
      </Field>
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-1" checked={form.verify_ssl !== false} onChange={e=>f('verify_ssl',e.target.checked)}/>
        <span>
          Check the certificate
          <span className="block text-xs text-slate-500">Keep this on. Turn it off only for a server of your own with a certificate it made itself.</span>
        </span>
      </label>
      <div className="flex justify-end gap-2 mt-2">
        <button onClick={()=>setModal(null)} className="btn-secondary">Cancel</button>
        <button onClick={()=>modal==='add'?add.mutate():upd.mutate()} disabled={add.isPending||upd.isPending} className="btn-primary">
          {(add.isPending||upd.isPending)?'Saving…':'Save'}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <PageActions>
        {sources.length > 1 && <button onClick={syncAll} className="btn-secondary">Sync All Sources</button>}
        <button onClick={()=>{setForm(EMPTY_SOURCE);setModal('add')}} className="btn-primary">Add SIS Source</button>
      </PageActions>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Source','School Year','Last Sync','Status',''].map(h=><th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {sources.map(s=>{
              const tested = testRes[s.id];
              const [kind, word, detail] =
                testing===s.id ? ['wait', 'Testing…'] :
                syncing===s.id ? ['wait', 'Syncing…'] :
                tested         ? [tested.ok ? 'good' : 'bad', tested.ok ? 'Connected' : 'Failed', tested.ok ? `Organizations: ${tested.orgs?.map(o=>o.name).join(', ')}` : tested.error] :
                !s.is_active   ? ['off', 'Off'] :
                s.last_error   ? ['bad', 'Error', s.last_error] :
                s.last_sync    ? ['good', 'Synced'] : ['wait', 'Not Synced Yet'];
              return (
                <tr key={s.id}>
                  <td>
                    <div className="font-semibold text-slate-900">{s.name}</div>
                    <div className="text-xs text-slate-500 font-mono break-all">{s.base_url}</div>
                  </td>
                  <td data-label="School Year">{s.school_year || '—'}</td>
                  <td data-label="Last Sync" className="whitespace-nowrap">{s.last_sync ? new Date(s.last_sync).toLocaleString() : 'Never'}</td>
                  <td data-label="Status">
                    <Status kind={kind}>{word}</Status>
                    {detail && <div className="text-xs text-slate-500 max-w-xs break-words">{detail}</div>}
                  </td>
                  <td className="text-right">
                    <RowMenu label={s.name} items={[
                      { label: 'Sync Now', disabled: syncing===s.id, onClick: () => sync(s.id) },
                      { label: 'Test', disabled: testing===s.id, onClick: () => test(s.id) },
                      { label: 'Edit', onClick: () => { setForm({...s,client_secret:''}); setModal(s); } },
                      { label: 'Remove', danger: true, onClick: async () => {
                        if (await ask({ title: `Remove ${s.name}?`, text: 'ClassGuard stops syncing from it.', action: 'Remove' })) del.mutate(s.id);
                      } },
                    ]}/>
                  </td>
                </tr>
              );
            })}
            {!sources.length && <tr><td colSpan={5} className="text-center text-slate-500">No OneRoster sources yet. Add your SIS connection.</td></tr>}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title={modal==='add'?'Add OneRoster / SIS Source':'Edit Source'} onClose={()=>setModal(null)}>
          {sourceForm}
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Schools tab — the district's schools and which users/classes belong to
// each (migration 105, services/schools.js). Memberships come from each
// school's Google OU prefixes, from OneRoster, or are added per user on the
// user's page.
// ---------------------------------------------------------------------------
function SchoolForm({ initial, onSave, onCancel, saving, error }) {
  const [name, setName] = useState(initial?.name || '');
  const [prefixes, setPrefixes] = useState((initial?.ou_prefixes || []).join('\n'));
  return (
    <div className="flex flex-col gap-3">
      <Field label="School Name">
        <input className={INPUT} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. High School" />
      </Field>
      <Field label="Google OU Prefixes" hint="one per line; users in these OUs (or below them) belong to this school">
        <textarea className={`${INPUT} font-mono text-xs`} rows={4} value={prefixes}
          onChange={e => setPrefixes(e.target.value)}
          placeholder={'/Students/High School\n/Employees/High School'} />
      </Field>
      {initial?.oneroster_sourced_id && (
        <p className="text-xs text-slate-500">This school comes from OneRoster; its students, staff and classes also follow the SIS.</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={saving || !name.trim()}
          onClick={() => onSave({ name: name.trim(), ou_prefixes: prefixes.split('\n').map(p => p.trim()).filter(Boolean) })}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

function SchoolsTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null); // { mode: 'new'|'edit', school }
  const [error, setError] = useState(null);
  const [lastRecompute, setLastRecompute] = useState(null);

  const { data: schools = [], isLoading } = useQuery({
    queryKey: ['schools-admin'],
    queryFn:  () => api.get('/schools?counts=1&all=1'),
  });
  const { data: suggestions = [] } = useQuery({
    queryKey: ['school-suggestions'],
    queryFn:  () => api.get('/schools/suggestions'),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['schools-admin'] });
    qc.invalidateQueries({ queryKey: ['school-suggestions'] });
    qc.invalidateQueries({ queryKey: ['schools'] });
  };
  const save = useMutation({
    mutationFn: ({ id, body }) => (id ? api.patch(`/schools/${id}`, body) : api.post('/schools', body)),
    onSuccess:  (row) => { setModal(null); setError(null); setLastRecompute(row?.recompute || null); refresh(); },
    onError:    (err) => setError(err.message),
  });
  const recompute = useMutation({
    mutationFn: () => api.post('/schools/recompute'),
    onSuccess:  (r) => { setLastRecompute(r); refresh(); },
  });

  const active   = schools.filter(s => s.is_active);
  const archived = schools.filter(s => !s.is_active);

  return (
    <div className="flex flex-col gap-4">
      <PageActions>
        <button className="btn-secondary" onClick={() => recompute.mutate()} disabled={recompute.isPending}>{recompute.isPending ? 'Recomputing…' : 'Recompute Now'}</button>
        <button className="btn-primary" onClick={() => { setError(null); setModal({ mode: 'new' }); }}>Add School</button>
      </PageActions>
      <p className="text-sm text-slate-500">
        Schools scope later features (like In-School Suspension roles) to the right buildings. Users belong to a school
        through its Google OU prefixes, through OneRoster, or by being added on their user page.
      </p>

      {lastRecompute && (
        <div className="text-xs text-slate-500">
          Recomputed: {lastRecompute.ou_memberships} OU memberships, {lastRecompute.classes_updated} class school(s) updated.
        </div>
      )}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th>School</th>
              <th>Google OU Prefixes</th>
              <th className="text-right">Students</th>
              <th className="text-right">Staff</th>
              <th className="text-right">Classes</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="text-center text-slate-500">Loading…</td></tr>}
            {!isLoading && active.length === 0 && (
              <tr><td colSpan={6} className="text-center text-slate-500">No schools yet. Add one, or use a suggestion below.</td></tr>
            )}
            {active.map(s => (
              <tr key={s.id}>
                <td className="font-medium text-slate-800">
                  {s.name}
                  {s.oneroster_sourced_id && <span className="ml-2 text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">OneRoster</span>}
                </td>
                <td data-label="Google OU Prefixes" className="font-mono text-xs">
                  {(s.ou_prefixes || []).length ? s.ou_prefixes.map(p => <div key={p}>{p}</div>) : <span className="text-slate-500">—</span>}
                </td>
                <td data-label="Students" className="text-right">{s.student_count}</td>
                <td data-label="Staff" className="text-right">{s.staff_count}</td>
                <td data-label="Classes" className="text-right">{s.class_count}</td>
                <td className="text-right whitespace-nowrap">
                  <RowMenu label={s.name} items={[
                    { label: 'Edit', onClick: () => { setError(null); setModal({ mode: 'edit', school: s }); } },
                    { label: 'Archive', onClick: async () => {
                      if (await ask({ title: `Archive ${s.name}?`, text: 'Its members are removed from it; you can restore it later.', action: 'Archive' })) save.mutate({ id: s.id, body: { is_active: false } });
                    } },
                  ]}/>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {suggestions.length > 0 && (
        <div className="card p-4">
          <h3 className="text-sm font-semibold text-slate-700 mb-1">Suggested from Your Google OUs</h3>
          <p className="text-xs text-slate-500 mb-3">
            Second-level OUs under your OU role rules. Names found under both students and staff are most likely schools;
            departments and inactive OUs usually aren't.
          </p>
          <div className="divide-y divide-slate-100">
            {suggestions.map(sg => (
              <div key={sg.name} className="flex items-center gap-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-slate-800">
                    {sg.name}
                    {sg.likely_school && <span className="ml-2 text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded">likely a school</span>}
                    {sg.probably_not && <span className="ml-2 text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">probably not a school</span>}
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">{sg.ou_prefixes.join(', ')}</div>
                  <div className="text-xs text-slate-500">{sg.students} students · {sg.staff} staff</div>
                </div>
                <button className="btn-secondary"
                  onClick={() => { setError(null); setModal({ mode: 'new', school: { name: sg.name, ou_prefixes: sg.ou_prefixes } }); }}>
                  Add as School…
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {archived.length > 0 && (
        <div className="text-xs text-slate-500">
          Archived: {archived.map(s => (
            <span key={s.id} className="mr-3">
              {s.name}{' '}
              <button className="text-primary-600 hover:underline" onClick={() => save.mutate({ id: s.id, body: { is_active: true } })}>Restore</button>
            </span>
          ))}
        </div>
      )}

      {modal && (
        <Modal title={modal.mode === 'new' ? 'Add School' : `Edit ${modal.school.name}`} onClose={() => setModal(null)}>
          <SchoolForm
            initial={modal.school}
            saving={save.isPending}
            error={error}
            onCancel={() => setModal(null)}
            onSave={(body) => save.mutate({ id: modal.mode === 'edit' ? modal.school.id : null, body })}
          />
        </Modal>
      )}
    </div>
  );
}

const TABS = ['Overview','Google Classroom','OneRoster / SIS','Schools'];

export default function RosterPage() {
  const [tab, setTab] = useState('Overview');

  const { data: status = {} } = useQuery({
    queryKey: ['roster-status'],
    queryFn:  () => api.get('/roster/status'),
    refetchInterval: 30_000,
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Roster Sync">Brings classes and rosters in from Google Classroom or your SIS.</PageHeader>

      <Tabs tabs={TABS} value={tab} onChange={setTab}/>

      {tab==='Overview'           && <OverviewTab status={status}/>}
      {tab==='Google Classroom'   && <ClassroomTab/>}
      {tab==='OneRoster / SIS'    && <OneRosterTab/>}
      {tab==='Schools'            && <SchoolsTab/>}
    </div>
  );
}
