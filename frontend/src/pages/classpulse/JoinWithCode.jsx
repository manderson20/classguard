import { useState } from 'react';
import { useNavigate } from 'react-router';

// /pulse: for who has a code but no link, such as a visitor or a borrowed device.
export default function JoinWithCode() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <form className="card p-8 max-w-sm w-full text-center" onSubmit={e => { e.preventDefault(); navigate(`/pulse/${code}`); }}>
        <h1 className="text-xl font-bold text-slate-900 mb-4">Join a Lesson</h1>
        <label>
          <span className="text-sm text-slate-600">Type the code from the class screen</span>
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false}
            className="input mt-3 text-center font-mono text-2xl! tracking-[0.3em]" />
        </label>
        <button disabled={code.length < 6} className="btn-primary w-full justify-center mt-4">Join</button>
      </form>
    </main>
  );
}
