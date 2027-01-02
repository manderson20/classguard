import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import LookBack from '../../components/classpulse/LookBack';
import { dueText } from '../../components/classpulse/RunControls';

// /pulse: for who has a code but no link, such as a visitor or a borrowed device, and
// for students who look for a lesson that stays open after class.
export default function JoinWithCode() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [code, setCode] = useState('');
  const { data: me } = useQuery({ queryKey: ['my-lesson'], queryFn: () => api.get('/my-lesson'), enabled: !!user });
  const lessons = [me?.lesson && { ...me.lesson, now: true }, ...(me?.to_finish || [])].filter(Boolean);
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-sm w-full space-y-4">
        <form className="card p-8 text-center" onSubmit={e => { e.preventDefault(); navigate(`/pulse/${code}`); }}>
          <h1 className="text-xl font-bold text-slate-900 mb-4">Join a Lesson</h1>
          <label>
            <span className="text-sm text-slate-600">Type the code from your teacher</span>
            <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false}
              className="input mt-3 text-center font-mono text-2xl! tracking-[0.3em]" />
          </label>
          <button disabled={code.length < 6} className="btn-primary w-full justify-center mt-4">Join</button>
        </form>
        {lessons.length > 0 && (
          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">Your Lessons</h2>
            <div className="space-y-2">
              {lessons.map(l => (
                <Link key={l.code} to={`/pulse/${l.code}`} className="card block px-5 py-3 hover:border-primary-600">
                  <span className="block font-semibold text-slate-900">{l.now ? 'Your class’s lesson' : l.title || 'Lesson'}</span>
                  <span className="block text-sm text-slate-600">{l.now ? 'Open now' : `${l.class_name} · Open until ${dueText(l.due_at)}`}</span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {me && <LookBack me={me} />}
        {!loading && !user && (
          <p className="text-center text-sm text-slate-600"><Link to="/login?next=/pulse" className="inline-flex items-center min-h-11 font-medium text-primary-700 hover:underline">Sign in to see your lessons</Link></p>
        )}
      </div>
    </main>
  );
}
