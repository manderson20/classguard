import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiContentCopy } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import InstructionsLink from '../InstructionsLink';

const SCOPES = ['https://www.googleapis.com/auth/presentations.currentonly', 'https://www.googleapis.com/auth/script.container.ui'];
const PICTURES = [['icon-128.png', 'Icon (128 x 128)'], ['icon-32.png', 'Icon (32 x 32)'], ['banner.png', 'Banner (220 x 140)'], ['screenshot.png', 'Screenshot (1280 x 800)']];

function Copy({ name, text }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { return tell('It wasn’t copied', 'Your browser doesn’t allow copying on this page.'); }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="text-sm text-slate-800 break-all min-w-0">{name}</span>
      <button type="button" onClick={copy} aria-label={`Copy ${name}`} className="btn-secondary flex-shrink-0 inline-flex items-center gap-1.5">
        <Icon path={copied ? mdiCheck : mdiContentCopy} size={0.7} />{copied ? 'Copied' : 'Copy'}
      </button>
    </li>
  );
}

// What an administrator puts into Google to give teachers the panel
export default function SlidesPanelSetup() {
  const { data, error } = useQuery({ queryKey: ['slides-panel'], queryFn: () => api.get('/settings/slides-panel') });
  return (
    <section className="card p-5 max-w-3xl mt-5">
      <h2 className="font-semibold text-slate-900">Google Slides Panel</h2>
      <p className="text-sm text-slate-500 mt-0.5 mb-3">Teachers can add questions inside Google Slides. You set it up in Google once. <InstructionsLink to="google-slides-panel" /></p>
      {error && <p className="text-sm text-red-700">{error.message}</p>}
      {data && !data.address && <p className="text-sm text-amber-800">ClassGuard needs a secure address first, one that starts with https. Set it under <Link to="/admin/ha/certificate" className="underline">Certificate</Link>.</p>}
      {data?.address && (
        <>
          <h3 className="label">Files for Apps Script</h3>
          <ul className="divide-y divide-slate-100 mb-4">{data.files.map(f => <Copy key={f.name} {...f} />)}</ul>
          <h3 className="label">OAuth Scopes</h3>
          <ul className="divide-y divide-slate-100 mb-4">{SCOPES.map(s => <Copy key={s} name={s} text={s} />)}</ul>
          <h3 className="label">Pictures for the Store Listing</h3>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {PICTURES.map(([file, name]) => <li key={file}><a href={`/slides-panel/${file}`} download={`classguard-${file}`} className="text-primary-700 hover:underline pointer-coarse:inline-block pointer-coarse:py-2">{name}</a></li>)}
          </ul>
          <p className="text-sm text-slate-500 mt-4">The link in the panel opens {data.address}.</p>
        </>
      )}
    </section>
  );
}
