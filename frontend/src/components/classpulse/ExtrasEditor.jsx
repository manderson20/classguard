import { useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiVolumeHigh, mdiWeb } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import Modal from '../Modal';
import SlideExtras from './SlideExtras';

const LINK = 'inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline disabled:opacity-50 pointer-coarse:min-h-11';
const MAX_SOUND = 20 * 1024 * 1024;

function WebsiteModal({ page, onDone, onClose }) {
  const [url, setUrl] = useState(page.website?.url || '');
  const [label, setLabel] = useState(page.website?.label || '');
  const [state, setState] = useState({});
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    await api.put(`/classpulse/pages/${page.id}/website`, { url, label }).then(onDone, err => setState({ error: err.message }));
  };
  return (
    <Modal title="Website on This Slide" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" form="slide-website" className="btn-primary" disabled={state.busy || !url.trim()}>{state.busy ? 'Saving…' : 'Save'}</button>
      </>
    )}>
      <form id="slide-website" onSubmit={save} className="space-y-4">
        <label className="block"><span className="label">Address</span><input autoFocus inputMode="url" maxLength={2000} className="input" placeholder="www.example.org" value={url} onChange={e => setUrl(e.target.value)} /></label>
        <label className="block"><span className="label">Name on the Button</span><input maxLength={60} className="input" placeholder="Optional" value={label} onChange={e => setLabel(e.target.value)} /></label>
        <p className="text-sm text-slate-600">It opens in a new tab. Your school’s filter still applies, and <strong>Practice</strong> tells you if it is blocked for your students. If you start with <strong>Lesson Only</strong>, students can’t open it. Choose <strong>Lesson and These Websites</strong> instead.</p>
        {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      </form>
    </Modal>
  );
}

// A website that opens from a button, and a sound, for one slide
export default function ExtrasEditor({ page, onPage }) {
  const file = useRef(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const upload = async e => {
    const sound = e.target.files?.[0];
    e.target.value = '';
    if (!sound) return;
    if (sound.size > MAX_SOUND) { tell('This sound is too large', 'It can be 20 MB at most.'); return; }
    setBusy(true);
    const form = new FormData();
    form.append('file', sound);
    await api.post(`/classpulse/pages/${page.id}/audio`, form).then(({ audio }) => onPage(p => ({ ...p, audio })), err => tell('The sound wasn’t added', err.message));
    setBusy(false);
  };
  const drop = what => (what === 'audio' ? api.delete(`/classpulse/pages/${page.id}/audio`) : api.put(`/classpulse/pages/${page.id}/website`, { url: '' }))
    .then(() => onPage(p => ({ ...p, [what]: null })), err => tell('That didn’t work', err.message));
  return (
    <div className="border-t border-slate-200 pt-3">
      <SlideExtras page={page} className="mb-2" />
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <button type="button" className={LINK} onClick={() => setAsking(true)}><Icon path={mdiWeb} size={0.75} />{page.website ? 'Change Website' : 'Add a Website'}</button>
        {page.website && <button type="button" className={LINK} onClick={() => drop('website')}>Remove Website</button>}
        <button type="button" className={LINK} disabled={busy} onClick={() => file.current.click()}><Icon path={mdiVolumeHigh} size={0.75} />{busy ? 'Adding…' : page.audio ? 'Change Sound' : 'Add a Sound'}</button>
        {page.audio && <button type="button" className={LINK} onClick={() => drop('audio')}>Remove Sound</button>}
      </div>
      <input ref={file} type="file" accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav" className="hidden" onChange={upload} />
      {asking && <WebsiteModal page={page} onClose={() => setAsking(false)} onDone={({ website }) => { onPage(p => ({ ...p, website })); setAsking(false); }} />}
    </div>
  );
}
