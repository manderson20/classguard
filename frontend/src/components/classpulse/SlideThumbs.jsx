import { useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiVideoOutline } from '@mdi/js';
import { kindOf } from '../../lib/pulseKinds';
import AuthedImage from '../AuthedImage';
import { pictureOf } from './SlideBox';

// The slide in small. Its picture is loaded once it is in view.
function Face({ page }) {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); seen.disconnect(); } }, { rootMargin: '200px' });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  return (
    <span ref={ref} className="block aspect-video bg-white overflow-hidden">
      {page.video ? <span className="h-full bg-slate-900 text-white flex flex-col items-center justify-center gap-1 px-2 text-center"><Icon path={mdiVideoOutline} size={1} /><span className="text-[10px] leading-tight line-clamp-2">{page.video.title}</span></span> : page.image_url
        ? near && <AuthedImage src={pictureOf(page)} className="w-full h-full object-contain text-[10px]!" />
        : <span className="block p-2 text-[10px] leading-tight text-slate-600 break-words"><b className="block text-slate-900 text-xs">{page.title || 'Empty Slide'}</b>{page.body?.slice(0, 120)}</span>}
    </span>
  );
}

export default function SlideThumbs({ pages, selected, onSelect }) {
  return (
    <ul aria-label="Slides" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
      {pages.map((p, i) => {
        const on = p.id === selected;
        const kind = p.video ? { icon: mdiVideoOutline, label: 'Video' } : p.questions?.[0] && kindOf(p.questions[0].question_type);
        return (
          <li key={p.id}>
            <button type="button" aria-current={on || undefined} onClick={() => onSelect(p.id)} className={`flex gap-2 w-full text-left p-2 rounded-lg ${on ? 'bg-primary-50' : 'hover:bg-slate-50'}`}>
              <span className="w-4 text-xs text-slate-500 pt-0.5">{i + 1}</span>
              <span className="flex-1 min-w-0">
                <span className={`block rounded-md overflow-hidden ${on ? 'ring-2 ring-primary-600' : 'ring-1 ring-slate-300'}`}><Face page={p} /></span>
                <span className="flex items-center gap-1 mt-1 min-h-4 text-xs text-slate-600">
                  {kind && <Icon path={kind.icon} size={0.55} className="text-primary-700 flex-shrink-0" />}
                  <span className="truncate">{kind ? kind.label : p.title || 'No answer'}</span>
                  {p.video ? p.questions?.length > 0 && <span className="flex-shrink-0 ml-auto">{p.questions.length} {p.questions.length === 1 ? 'question' : 'questions'}</span> : p.questions?.length > 1 && <span className="flex-shrink-0">+{p.questions.length - 1}</span>}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
