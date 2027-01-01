// The row above each tab: time, building and what the tab adds itself.
export function Pick({ label, all, options = [], value, onChange }) {
  return (
    <select className="input w-auto! max-w-full" aria-label={label} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">{all}</option>
      {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  );
}

export default function Filters({ time, schools, params, show, children }) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-5">
      {time}
      {(schools?.length > 1 || params.get('school')) && (
        <Pick label="Building" all="All Buildings" options={schools?.map(s => [s.id, s.name])} value={params.get('school')}
          onChange={school => show({ school, page: '' })} />
      )}
      {children}
    </div>
  );
}
