// The <option>s for an account type dropdown: built-in types, then the
// school's own. Values are read back with fromValue() in lib/accountTypes.js.
export default function AccountTypeOptions({ builtin, types }) {
  return (
    <>
      {builtin.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
      {types.length > 0 && (
        <optgroup label="Your account types">
          {types.map(t => <option key={t.id} value={`type:${t.id}`}>{t.name}</option>)}
        </optgroup>
      )}
    </>
  );
}
