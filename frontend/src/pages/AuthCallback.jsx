import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';

export default function AuthCallback() {
  const { login }  = useAuth();
  const navigate   = useNavigate();
  const processed  = useRef(false);

  useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const params = new URLSearchParams(window.location.search);
    const code   = params.get('code');
    const error  = params.get('error');

    if (error || !code) {
      navigate('/login?error=' + encodeURIComponent(error || 'missing_code'), { replace: true });
      return;
    }

    const expected = sessionStorage.getItem('cg_login_state');
    sessionStorage.removeItem('cg_login_state');
    if (!expected || params.get('state') !== expected) {
      navigate('/login?error=' + encodeURIComponent('That sign-in didn\'t start in this tab. Please sign in again.'), { replace: true });
      return;
    }

    api.post('/auth/google', {
      code,
      redirect_uri: `${window.location.origin}/auth/callback`,
    })
      .then(({ token }) => login(token))
      .then((user) => {
        const next = sessionStorage.getItem('cg_login_next');
        sessionStorage.removeItem('cg_login_next');
        // Students don't have access to the teacher dashboard — but a
        // ClassPulse join page (/pulse/<code>) is exactly where a student
        // belongs, and it needs their signed-in identity to record answers.
        // Every other RequireAuth route still gates on teacher+ roles.
        if (user.role === 'student') {
          if (next && next.startsWith('/pulse/')) {
            navigate(next, { replace: true });
          } else {
            localStorage.removeItem('cg_token');
            navigate('/login?error=student_not_allowed', { replace: true });
          }
        } else {
          navigate(next && next.startsWith('/') ? next : '/', { replace: true });
        }
      })
      .catch((err) => {
        console.error('Auth callback error:', err);
        navigate('/login?error=' + encodeURIComponent(err.message), { replace: true });
      });
  }, [login, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="text-center">
        <div className="text-4xl mb-4">🛡️</div>
        <p className="text-slate-600 text-sm">Signing you in…</p>
      </div>
    </div>
  );
}
