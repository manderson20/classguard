import { Fragment, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCheckBold, mdiChevronDown, mdiChevronRight } from '@mdi/js';
import { many } from '../../lib/filters';
import { Percent } from './Marks';

function Bar({ value, right }) {
  if (value === null || value === undefined) return <span className="text-slate-500">—</span>;
  return (
    <span className="flex items-center gap-2 text-sm text-slate-900 tabular-nums">
      <span className="h-2 flex-1 min-w-10 rounded bg-slate-200"><span className={`block h-2 rounded ${right ? 'bg-green-600' : 'bg-primary-500'}`} style={{ width: `${value}%` }} /></span>
      <span className="w-9 text-right">{value}%</span>
    </span>
  );
}

// The same lesson in several sections: how each question went, all together and apart
export default function CompareSections({ data }) {
  const [open, setOpen] = useState(() => data.questions[0]?.id);
  const columns = q => [q.all, ...q.sections];
  return (
    <div>
      <p className="text-sm text-slate-600 mb-3">How many answered right. The questions most students missed come first.</p>
      <div className="table-card">
        <table>
          <thead>
            <tr><th className="sticky left-0 bg-slate-50 z-1">Question</th><th className="text-center">All Sections</th>
              {data.sections.map(s => <th key={s.id} className="text-center normal-case">{s.name}<span className="block font-normal text-slate-600">{many(s.students, 'student')}</span></th>)}</tr>
          </thead>
          <tbody>
            {data.questions.map((q) => {
              const on = open === q.id, most = q.all.options.length ? [...q.all.options].sort((a, b) => b.count - a.count)[0] : q.all.common?.[0];
              const rows = q.all.options.length ? q.all.options.map((o, i) => [o.text, o.is_correct, columns(q).map(c => c?.options[i]?.percent)])
                : (q.all.common || []).map(x => [x.text, false, columns(q).map(c => (c ? c.common?.find(y => y.text.toLowerCase() === x.text.toLowerCase())?.percent ?? 0 : null))]);
              return (
                <Fragment key={q.id}>
                  <tr>
                    <td className="sticky left-0 bg-white z-1 min-w-48 max-w-80">
                      <button type="button" aria-expanded={on} disabled={!rows.length} onClick={() => setOpen(on ? null : q.id)} className="flex items-start gap-2 text-left font-medium text-slate-900">
                        <Icon path={on ? mdiChevronDown : mdiChevronRight} size={0.8} className={`flex-shrink-0 mt-0.5 ${rows.length ? 'text-slate-500' : 'invisible'}`} />
                        <span>{q.prompt}{!on && most && <span className="block font-normal text-slate-600">Most common answer: {most.text}</span>}</span>
                      </button>
                    </td>
                    {columns(q).map((c, i) => <td key={i} className="px-1.5! min-w-24"><Percent value={c?.percent} large={!i} /></td>)}
                  </tr>
                  {on && rows.map(([text, right, values]) => (
                    <tr key={text} className="bg-slate-50">
                      <td className="sticky left-0 bg-slate-50 z-1 pl-12! py-2!"><span className={right ? 'inline-flex items-center gap-1.5 font-semibold text-green-800' : 'text-slate-800'}>{text}{right && <Icon path={mdiCheckBold} size={0.6} title="Right" />}</span></td>
                      {values.map((v, i) => <td key={i} className="py-2!"><Bar value={v} right={right} /></td>)}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
