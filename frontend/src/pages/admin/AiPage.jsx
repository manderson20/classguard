import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import InstructionsLink from '../../components/InstructionsLink';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const CATEGORIES = {
  education: 'Education', reference: 'Reference', productivity: 'Productivity', news: 'News', social_media: 'Social Media',
  gaming: 'Gaming', streaming: 'Streaming', shopping: 'Shopping', adult: 'Adult', advertising: 'Advertising', security: 'Security',
  unknown: 'Unknown',
};
const category = key => CATEGORIES[key] || key;

function Field({ label, children }) {
  return <label className="block text-sm font-medium text-slate-700"><span className="block mb-1">{label}</span>{children}</label>;
}

function AiSettings() {
  const qc = useQueryClient();
  const mayEdit = useAuth().can('settings.edit'); // saved with the other settings
  const [draft, setDraft] = useState({}); // only what was changed, so saving never blanks the rest
  const [saved, setSaved] = useState(false);
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn:  () => api.get('/settings').catch(() => ({})),
  });
  const savedProvider = appSettings?.ai_provider || 'claude';
  const form = {
    ai_provider: savedProvider, ai_model: appSettings?.ai_model || '', ai_base_url: appSettings?.ai_base_url || '',
    ...draft, ai_api_key: draft.ai_api_key || '', // never filled in
  };
  const sameProvider = form.ai_provider === savedProvider;
  const change = (key, value) => { setSaved(false); setDraft(d => ({ ...d, [key]: value })); };
  // A key, model or address of one provider must not go to another.
  const changeProvider = (ai_provider) => {
    setSaved(false);
    setDraft(ai_provider === savedProvider ? {} : { ai_provider, ai_api_key: '', ai_model: '', ai_base_url: '' });
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = { ...draft };
      if (sameProvider && !body.ai_api_key) delete body.ai_api_key; // blank = keep current
      if (Object.keys(body).length) await api.put('/settings', body);
      await qc.invalidateQueries({ queryKey: ['app-settings'] });
    },
    onSuccess: () => { setDraft({}); setSaved(true); },
  });

  return (
    <form className="card p-4 sm:p-6 max-w-3xl space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <h2 className="font-semibold text-slate-900">AI Provider Configuration</h2>
      <p className="text-sm text-slate-500">
        Only the website&apos;s domain name is sent to the provider. Each domain is classified once.
      </p>
      <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
        The AI platform(s) also receive flagged student screenshots, which can show a student&apos;s name and screen.{' '}
        <InstructionsLink to="ai-classifier" />
      </p>
      <fieldset disabled={!mayEdit} className="grid sm:grid-cols-2 gap-4">
        <Field label="Provider">
          <select className="input" value={form.ai_provider} onChange={e => changeProvider(e.target.value)}>
            <option value="claude">Claude (Anthropic)</option>
            <option value="openai">OpenAI / Compatible</option>
            <option value="ollama">Ollama (Local)</option>
          </select>
        </Field>
        <Field label="Model (Leave Blank for Default)">
          <input className="input" value={form.ai_model} onChange={e => change('ai_model', e.target.value)}
            placeholder={{ claude: 'claude-haiku-4-5-20251001', openai: 'gpt-4o-mini' }[form.ai_provider] || 'llama3.2'} />
        </Field>
        {form.ai_provider !== 'ollama' && (
          <Field label="API Key">
            <input type="password" autoComplete="new-password" className="input" value={form.ai_api_key} onChange={e => change('ai_api_key', e.target.value)}
              placeholder={sameProvider && appSettings?.ai_api_key ? 'Leave blank to keep the saved one' : undefined} />
          </Field>
        )}
        {form.ai_provider !== 'claude' && (
          <Field label={form.ai_provider === 'ollama' ? 'Ollama URL' : 'API Base URL (For OpenAI-Compatible)'}>
            <input className="input" value={form.ai_base_url} onChange={e => change('ai_base_url', e.target.value)}
              placeholder={form.ai_provider === 'ollama' ? 'http://localhost:11434' : 'https://api.openai.com'} />
          </Field>
        )}
      </fieldset>
      {mayEdit && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={save.isPending}>Save Settings</button>
          {saved && <Status kind="good">Saved</Status>}
          {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
        </div>
      )}
    </form>
  );
}

function ClassifyForm() {
  const qc = useQueryClient();
  const [domain, setDomain] = useState('');
  const classify = useMutation({
    mutationFn: () => api.post('/ai/classify', { domain: domain.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['classifications'] });
      qc.invalidateQueries({ queryKey: ['ai-stats'] });
    },
  });
  const r = classify.data;

  return (
    <form className="card p-4 mb-5" onSubmit={e => { e.preventDefault(); classify.mutate(); }}>
      <h2 className="font-semibold text-slate-900 mb-3">Classify a Domain</h2>
      <div className="flex gap-2 max-w-xl">
        <input className="input" value={domain} onChange={e => setDomain(e.target.value)} aria-label="Domain" placeholder="example.com" />
        <button className="btn-secondary" disabled={!domain.trim() || classify.isPending}>{classify.isPending ? 'Classifying…' : 'Classify'}</button>
      </div>
      {r && (
        <div className="mt-3 text-sm text-slate-600 flex flex-wrap gap-x-4 gap-y-1" role="status">
          <span className="font-semibold text-slate-900">{category(r.category)}</span>
          {r.is_educational && <Status kind="good">Educational</Status>}
          {r.is_time_wasting && <Status kind="warn">Time-Wasting</Status>}
          {r.is_productive && <Status kind="info">Productive</Status>}
          <span>Confidence: {Math.round((r.confidence || 0) * 100)}%</span>
          {r.reasoning && <span className="basis-full">{r.reasoning}</span>}
        </div>
      )}
      {classify.isError && <p role="alert" className="mt-2 text-sm text-red-600">{classify.error.message}</p>}
    </form>
  );
}

function ClassificationsTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [filter, setFilter] = useState('');

  const { data = {}, isLoading, error } = useQuery({
    queryKey: ['classifications', filter],
    queryFn: () => api.get(`/ai/classifications${filter ? `?category=${filter}` : ''}`),
  });
  const { data: stats = [] } = useQuery({ queryKey: ['ai-stats'], queryFn: () => api.get('/ai/stats') });
  const remove = useMutation({
    mutationFn: d => api.delete(`/ai/classifications/${d}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['classifications'] });
      qc.invalidateQueries({ queryKey: ['ai-stats'] });
    },
  });
  const sites = data.classifications || [];
  const total = key => stats.find(s => s.category === key)?.total;
  const problem = error || remove.error;

  return (
    <>
      {can('ai_classifier.edit') && <ClassifyForm />}

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <select className="input sm:w-60!" aria-label="Category" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All Categories</option>
          {Object.entries(CATEGORIES).map(([key, text]) => <option key={key} value={key}>{text}{total(key) ? ` (${total(key)})` : ''}</option>)}
        </select>
        <span className="text-sm text-slate-500">{(data.total || 0).toLocaleString()} classified domain{Number(data.total) === 1 ? '' : 's'}</span>
      </div>

      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Domain</th><th>Category</th><th>Rating</th><th>Confidence</th><th>By</th><th>Classified</th><th /></tr></thead>
          <tbody>
            {!sites.length && !error && <EmptyRow loading={isLoading} columns={7}>No classifications yet.</EmptyRow>}
            {sites.map(c => (
              <tr key={c.id} className="relative">
                <td className="font-semibold text-slate-900 break-all max-md:pr-12!">{c.domain}</td>
                <td>{category(c.category)}</td>
                <td>{(c.is_educational || c.is_time_wasting) && (
                  <span className="inline-flex flex-wrap gap-x-4">
                    {c.is_educational && <Status kind="good">Educational</Status>}
                    {c.is_time_wasting && <Status kind="warn">Time-Wasting</Status>}
                  </span>
                )}</td>
                <td data-label="Confidence">{Math.round((c.confidence || 0) * 100)}%</td>
                <td data-label="By">{c.classified_by}</td>
                <td data-label="Classified">{new Date(c.classified_at).toLocaleDateString()}</td>
                <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                  {can('ai_classifier.delete') && <RowMenu label={c.domain} items={[
                    { label: 'Delete', danger: true, onClick: async () => {
                      if (await ask({ title: `Delete the classification of ${c.domain}?`, text: 'You can classify it again at any time.' })) remove.mutate(c.domain);
                    } },
                  ]} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const TABS = ['Classifications', 'AI Settings'];

export default function AiPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState(TABS[0]);
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="AI Content Classification">
        Sorts websites into educational, time-wasting and productive. The AI platform(s) also receive flagged student
        screenshots.
      </PageHeader>
      {can('settings.view') && <Tabs tabs={TABS} value={tab} onChange={setTab} />}
      {tab === 'Classifications' ? <ClassificationsTab /> : <AiSettings />}
    </div>
  );
}
