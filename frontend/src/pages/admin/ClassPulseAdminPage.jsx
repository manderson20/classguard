import { useState, useEffect } from 'react';
import api from '../../lib/api';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';

const DEFAULTS = {
  classpulse_response_retention_days: '90',
  classpulse_lesson_sharing: 'school_wide',
  classpulse_drawing_enabled: 'false',
};

export default function ClassPulseAdminPage() {
  const [settings, setSettings] = useState(DEFAULTS);
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [saved,    setSaved]    = useState(false);
  const [error,    setError]    = useState(null);

  useEffect(() => {
    api.get('/settings/classpulse-admin')
      .then(data => {
        setSettings({
          classpulse_response_retention_days: data.classpulse_response_retention_days ?? DEFAULTS.classpulse_response_retention_days,
          classpulse_lesson_sharing:          data.classpulse_lesson_sharing          ?? DEFAULTS.classpulse_lesson_sharing,
          classpulse_drawing_enabled:         data.classpulse_drawing_enabled         ?? DEFAULTS.classpulse_drawing_enabled,
        });
      })
      .catch(e => setError(e.message || 'Failed to load settings'))
      .finally(() => setLoading(false));
  }, []);

  const set = (key, value) => {
    setSettings(s => ({ ...s, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.put('/settings/classpulse-admin', settings);
      setSaved(true);
    } catch (e) {
      setError(e.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-slate-500">Loading…</div>;
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="ClassPulse Admin">District-wide policy for the ClassPulse interactive classroom module.</PageHeader>

      <form className="max-w-3xl space-y-5" onSubmit={e => { e.preventDefault(); save(); }}>
        <section className="card p-5">
          <h2 className="font-semibold text-slate-900">Data Retention</h2>
          <p className="text-sm text-slate-500 mt-0.5 mb-4">
            Controls how long ClassPulse session responses are kept after a session ends.
            Setting 0 disables automatic purging.
          </p>
          <label>
            <span className="label">Response Retention Period (Days)</span>
            <span className="flex items-center gap-3">
              <input type="number" min="0" max="3650" className="input w-28!"
                value={settings.classpulse_response_retention_days}
                onChange={e => set('classpulse_response_retention_days', e.target.value)} />
              <span className="text-sm text-slate-500">days after session end (0 = keep forever)</span>
            </span>
          </label>
        </section>

        <fieldset className="card p-5">
          <h2 className="font-semibold text-slate-900">Lesson Sharing</h2>
          <p className="text-sm text-slate-500 mt-0.5 mb-3">
            Controls whether teachers can share their lessons with other teachers in the district.
          </p>
          {[
            ['school_wide', 'School-Wide Sharing', 'Teachers can share lessons with any other teacher in the district'],
            ['own_only', 'Own Lessons Only', 'Lesson library is private to each teacher'],
          ].map(([value, label, text]) => (
            <label key={value} className="flex items-start gap-3 py-2 cursor-pointer text-sm">
              <input type="radio" name="lesson_sharing" value={value} className="mt-0.5 w-4 h-4 flex-shrink-0 accent-primary-600"
                checked={settings.classpulse_lesson_sharing === value} onChange={() => set('classpulse_lesson_sharing', value)} />
              <span>
                <span className="block font-medium text-slate-800">{label}</span>
                <span className="block text-slate-500">{text}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <section className="card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold text-slate-900">Drawing Canvas</h2>
            <span className="text-sm"><Status kind="wait">Planned</Status></span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5 mb-3">
            Allow students to respond with freehand drawings. Coming in a future update.
          </p>
          <label className="flex items-center gap-3 cursor-not-allowed text-sm text-slate-500">
            <input type="checkbox" disabled checked={settings.classpulse_drawing_enabled === 'true'} className="w-4 h-4" />
            Enable Drawing Responses District-Wide
          </label>
        </section>

        <p className="text-sm text-slate-500">
          Roles with the <strong>ClassPulse Settings</strong> permission can open this page. Teachers can always use ClassPulse.
        </p>

        <div className="flex items-center gap-3">
          <button disabled={saving} className="btn-primary">{saving ? 'Saving…' : 'Save Changes'}</button>
          {saved && <span className="text-sm"><Status kind="good">Saved</Status></span>}
          {error && <span className="text-sm text-red-700">{error}</span>}
        </div>
      </form>
    </div>
  );
}
