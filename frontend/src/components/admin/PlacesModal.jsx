import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiChevronDown, mdiChevronRight, mdiFolderOutline, mdiSchoolOutline } from '@mdi/js';
import api from '../../lib/api';
import Modal from '../Modal';

const students = (n) => `${n.toLocaleString()} ${n === 1 ? 'student' : 'students'}`;
const parentOf = (path) => path.slice(0, path.lastIndexOf('/'));
const within = (path, top) => path.startsWith(`${top}/`);

function Place({ icon, name, count, depth = 0, toggle, ...box }) {
  return (
    <div className={`flex items-center gap-2 pr-3 ${box.checked ? 'bg-primary-50' : 'hover:bg-slate-50'}`} style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
      {toggle}
      <label className="flex flex-1 items-center gap-2 min-w-0 py-2 text-sm cursor-pointer pointer-coarse:py-3">
        <input type="checkbox" {...box} />
        <Icon path={icon} size={0.75} className="text-slate-500 flex-shrink-0" />
        <span className="flex-1 min-w-0 break-words text-slate-900">{name}</span>
        <span className="text-slate-500 whitespace-nowrap">{students(count)}</span>
      </label>
    </div>
  );
}

// Which schools and Google OUs a role covers. value: null for the whole district,
// or a list of places (lib/places.js).
export default function PlacesModal({ role, value, onSave, onClose }) {
  const { data, error } = useQuery({ queryKey: ['place-choices'], queryFn: () => api.get('/users/places/choices') });
  const [limited, setLimited] = useState(!!value);
  const [schools, setSchools] = useState(() => new Set((value || []).map(p => p.school_id).filter(Boolean)));
  const [ous, setOus] = useState(() => new Set((value || []).filter(p => p.ou && !p.gone).map(p => p.ou)));
  const [opened, setOpened] = useState(() => new Set([...ous].flatMap(ou => ou.split('/').slice(1, -1).map((_, i, parts) => `/${parts.slice(0, i + 1).join('/')}`))));
  const [search, setSearch] = useState('');

  const flip = (set, change) => (key) => change(() => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; });
  const flipOu = (path) => setOus(now => {
    const next = new Set([...now].filter(ou => !within(ou, path))); // the OU brings those along
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const find = search.trim().toLowerCase();
  const found = (name) => !find || name.toLowerCase().includes(find);
  const all = data?.ous || [];
  const parents = new Set(all.map(o => parentOf(o.path)));
  const openAbove = (path) => { const up = parentOf(path); return !up || (opened.has(up) && openAbove(up)); };
  const shownSchools = (data?.schools || []).filter(s => found(s.name));
  const shownOus = all.filter(o => (find ? found(o.path.split('/').at(-1)) : openAbove(o.path)));
  const count = schools.size + ous.size;

  const save = () => onSave(limited ? [
    ...(data?.schools || []).filter(s => schools.has(s.id)).map(s => ({ school_id: s.id, ou: null, name: s.name })),
    ...[...ous].sort().map(ou => ({ school_id: null, ou, name: ou })),
  ] : null);

  return (
    <Modal title="Choose Places" onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={limited && (!data || !count)} onClick={save}>
        {!limited ? 'Use Whole District' : count ? `Use ${count} ${count === 1 ? 'Place' : 'Places'}` : 'Choose a Place'}
      </button>
    </>}>
      <p className="text-sm text-slate-500 mb-4">What the {role} role covers</p>
      <div className="space-y-2 text-sm">
        <label className="flex items-center gap-2 pointer-coarse:py-1.5"><input type="radio" name="covers" checked={!limited} onChange={() => setLimited(false)} /> Whole District</label>
        <label className="flex items-center gap-2 pointer-coarse:py-1.5"><input type="radio" name="covers" checked={limited} onChange={() => setLimited(true)} /> Only These Places</label>
      </div>
      {limited && error && <p role="alert" className="text-sm text-red-600 mt-4">{error.message}</p>}
      {limited && !error && (
        <>
          <input type="search" className="input mt-4" placeholder="School or OU Name" aria-label="School or OU name" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="mt-3 border border-slate-200 rounded-lg max-h-72 overflow-y-auto">
            {!data && <p className="p-3 text-sm text-slate-500">Loading…</p>}
            {data && !shownSchools.length && !shownOus.length && <p className="p-3 text-sm text-slate-500">{find ? 'No match' : 'No schools or Google OUs yet. Sync with Google or add schools under Roster Sync.'}</p>}
            {shownSchools.length > 0 && <div className="px-3 pt-3 pb-1 text-xs font-semibold text-slate-500">Schools</div>}
            {shownSchools.map(s => (
              <Place key={s.id} icon={mdiSchoolOutline} name={s.name} count={s.students} checked={schools.has(s.id)} onChange={() => flip(schools, setSchools)(s.id)} />
            ))}
            {shownOus.length > 0 && <div className="px-3 pt-3 pb-1 text-xs font-semibold text-slate-500">Google OUs</div>}
            {shownOus.map(({ path, students: n }) => {
              const name = path.split('/').at(-1);
              const included = [...ous].some(ou => within(path, ou));
              const isOpen = opened.has(path);
              return (
                <Place key={path} icon={mdiFolderOutline} name={find ? path : name} count={n} depth={find ? 0 : path.split('/').length - 2}
                  checked={included || ous.has(path)} disabled={included} onChange={() => flipOu(path)}
                  toggle={!find && (parents.has(path) ? (
                    <button type="button" aria-expanded={isOpen} aria-label={`OUs in ${name}`} className="text-slate-500 pointer-coarse:p-2" onClick={() => flip(opened, setOpened)(path)}>
                      <Icon path={isOpen ? mdiChevronDown : mdiChevronRight} size={0.75} />
                    </button>
                  ) : <span className="w-[1.125rem] pointer-coarse:w-8.5" />)} />
              );
            })}
          </div>
          <p className="text-xs text-slate-500 mt-2">OUs below a chosen OU are included.</p>
        </>
      )}
    </Modal>
  );
}
