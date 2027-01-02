import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { mdiAccountGroupOutline, mdiAccountOutline, mdiCheckCircleOutline, mdiCloseCircleOutline, mdiFolderOutline, mdiLanConnect, mdiShieldOutline } from '@mdi/js';
import api from '../../lib/api';
import { blockReason } from '../../lib/blockReason';
import { Trace } from '../WhyBlockedTrace';
import StudentPicker from './StudentPicker';
import { Icon, Result, Verdict, levelKind } from './levels';

const ICONS = { district: mdiShieldOutline, ou: mdiFolderOutline, group: mdiAccountGroupOutline, student: mdiAccountOutline, network: mdiLanConnect, subnet: mdiLanConnect };
const WHY = { website: 'Website', category: 'Category', blocklist: 'Blocklist', default: 'Only Allowed Websites Open' };
const note = text => <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{text}</p>;

function Levels({ data }) {
  const { site } = data;
  return (
    <section>
      <h2 className="font-semibold text-slate-900 mb-2">Levels, From the Top Down</h2>
      <ol className="card divide-y divide-slate-100 overflow-hidden">
        {data.levels.map((l, i) => {
          const rule = site?.levels[i];
          const decides = site?.decides === i;
          return (
            <li key={i} className={`flex items-center gap-3 px-4 py-3 ${decides ? (site.blocked ? 'bg-red-50' : 'bg-green-50') : ''}`}>
              <Icon path={ICONS[l.kind]} size={0.9} className="text-primary-600" />
              <span className="flex-1 min-w-0">
                <span className="block text-xs text-slate-600 break-words">{levelKind(l)}</span>
                <span className="block text-sm font-semibold text-slate-900 break-words">{l.name}</span>
              </span>
              {rule && (
                <span className="text-right">
                  {rule.rule === null ? <span className="text-sm text-slate-500">No Rule</span> : rule.rule === 'open' ? <span className="text-sm text-slate-700">No Filtering</span> : <Verdict blocked={rule.rule === 'deny'} />}
                  {rule.why && <span className="block text-xs text-slate-600">{WHY[rule.why]}</span>}
                </span>
              )}
              {decides && <span className="badge-slate text-xs">Decides</span>}
            </li>
          );
        })}
        {!data.levels.length && <li className="p-4 text-sm text-slate-600">No Policy</li>}
      </ol>
    </section>
  );
}

// Would a website open? For a student, for one policy by itself, or for any
// device on the school network.
export default function PolicyCheck({ on }) {
  const [params, setParams] = useSearchParams();
  const [who, setWho] = useState('student');
  const [policy, setPolicy] = useState('');
  const [place, setPlace] = useState('on_campus');
  const [address, setAddress] = useState('');
  const [text, setText] = useState('');
  const [asked, setAsked] = useState(null);
  const studentId = params.get('student');

  const { data: policies = [] } = useQuery({ queryKey: ['policies'], queryFn: () => api.get('/policies') });
  const levels = useQuery({
    queryKey: ['policy-map', who, studentId, place, address, asked], enabled: who === 'network' ? !!asked : who === 'student' && !!studentId, retry: false,
    queryFn: () => api.get(who === 'network' ? `/policies/map/network?address=${encodeURIComponent(address)}&site=${encodeURIComponent(asked)}` : `/policies/map/student/${studentId}?place=${place}${asked ? `&site=${encodeURIComponent(asked)}` : ''}`),
  });
  const ready = who === 'network' || (who === 'student' ? !!studentId : !!policy);
  const answer = useQuery({
    queryKey: ['policy-map', 'simulate', who, studentId, policy, place, address, asked], enabled: !!asked && ready, retry: false, gcTime: 0,
    queryFn: () => api.post('/policies/simulate', { domain: asked, ...(who === 'student' ? { student_id: studentId, location: place } : who === 'policy' ? { policy_id: policy } : { address }) }),
  });
  const student = levels.data?.student;
  const choose = u => setParams(u ? { tab: 'check', student: u.id } : { tab: 'check' }, { replace: true });
  const r = asked && ready ? answer.data : null;
  const site = on && who !== 'policy' ? levels.data?.site : null;
  // A class filter, Penalty Box, an exception or the network decided instead of the levels.
  const byLevels = site && r && site.blocked === r.blocked && site.decides !== null;
  // Networks at school with another answer. Not when a class or the Penalty Box decides.
  const elsewhere = who === 'student' && site && r && !site.blocked && r.blocked === !!site.on_network && (!r.blocked || r.reason === site.on_network) ? site.other_networks : [];
  const name = who === 'student' ? student?.name : who === 'policy' ? policies.find(p => p.id === policy)?.name : address ? `a device at ${address}` : 'any device on the school network';
  return (
    <div className="space-y-5">
      <form className="grid sm:flex sm:flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); if (text.trim()) { if (text.trim() === asked) answer.refetch(); setAsked(text.trim()); } }}>
        <div>
          <label htmlFor="check-who" className="label">Check For</label>
          <select id="check-who" className="input" value={who} onChange={e => setWho(e.target.value)}>
            <option value="student">A Student</option><option value="policy">One Policy</option><option value="network">School Network</option>
          </select>
        </div>
        {who === 'student' && <StudentPicker label="Student" className="sm:w-72" student={studentId ? student || { name: 'Loading…' } : null} onChoose={choose} />}
        {who === 'student' && (
          <div>
            <label htmlFor="check-place" className="label">Location</label>
            <select id="check-place" className="input" value={place} onChange={e => setPlace(e.target.value)}>
              <option value="on_campus">At School</option><option value="off_campus">Away From School</option>
            </select>
          </div>
        )}
        {who === 'network' && (
          <div>
            <label htmlFor="check-address" className="label">Address or Network (Optional)</label>
            <input id="check-address" className="input sm:w-56!" placeholder="10.0.20.15" autoComplete="off" value={address} onChange={(e) => { setAddress(e.target.value.trim()); setAsked(null); }} />
          </div>
        )}
        {who === 'policy' && (
          <div>
            <label htmlFor="check-policy" className="label">Policy</label>
            <select id="check-policy" className="input sm:w-72!" value={policy} onChange={e => setPolicy(e.target.value)}>
              <option value="">Choose a Policy</option>{policies.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="check-site" className="label">Website</label>
          <input id="check-site" className="input sm:w-72!" placeholder="example.com" autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
        </div>
        <button className="btn-primary justify-center" disabled={!ready || !text.trim() || answer.isFetching}>{answer.isFetching ? 'Checking…' : 'Check'}</button>
      </form>
      {(levels.error || answer.error) && note((levels.error || answer.error).message)}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <div className="space-y-5">
          {r && !answer.error && (
            <section className="card p-5 flex items-start gap-3" aria-live="polite">
              <Icon path={r.blocked ? mdiCloseCircleOutline : mdiCheckCircleOutline} size={1.3} className={r.blocked ? 'text-red-600' : 'text-green-700'} />
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-slate-900 break-words">{r.domain} {r.blocked ? 'is blocked' : 'opens'} for {name}</h2>
                <p className="text-sm text-slate-600">
                  {byLevels ? `${site.bookmark && !r.blocked ? 'A Google managed bookmark opens it. ' : ''}${levels.data.levels[site.decides].name} decides.` : r.blocked ? `Reason: ${blockReason(r.reason)}.` : 'Nothing blocks it.'}
                </p>
                {elsewhere.length > 0 && (
                  <ul className="mt-2 text-sm text-slate-700 space-y-0.5">
                    {elsewhere.map(n => <li key={n.subnet} className="break-words">{r.blocked ? 'Opens' : 'Blocked'} on network {n.subnet}{n.reason && `: ${blockReason(n.reason)}`}</li>)}
                  </ul>
                )}
              </div>
            </section>
          )}
          {on && who !== 'policy' && levels.data && !levels.error && <Levels data={levels.data} />}
          {r && !answer.error && (
            <details className="card p-4 text-sm" open={!on || who === 'policy'}>
              <summary className="cursor-pointer font-semibold text-slate-900 pointer-coarse:py-3">Every Step Checked</summary>
              <div className="mt-3"><Trace data={r} showChain={!on} /></div>
            </details>
          )}
        </div>
        {on && who !== 'policy' && levels.data && !levels.error && (
          <section className="card overflow-hidden">
            <h2 className="px-4 pt-4 font-semibold text-slate-900">Final Result for {who === 'student' ? student?.name : name}</h2>
            <Result data={levels.data} />
          </section>
        )}
      </div>
    </div>
  );
}
