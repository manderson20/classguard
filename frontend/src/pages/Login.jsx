import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';
import { googleSignInUrl } from '../lib/googleSignIn';
import GoogleLogo from '../components/GoogleLogo';
import logo from '../assets/logo.png';

export default function Login() {
  const { user, login } = useAuth();
  const navigate        = useNavigate();
  const [searchParams]  = useSearchParams();

  const [googleClientId, setGoogleClientId] = useState(null);
  const [configLoaded, setConfigLoaded]     = useState(false);
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);

  // Optional post-login destination (?next=/pulse/ABC123). Stashed in
  // sessionStorage because the Google flow round-trips through
  // accounts.google.com and lands on /auth/callback with only the OAuth
  // params — the query string here doesn't survive that trip.
  const nextParam = searchParams.get('next');
  useEffect(() => {
    if (nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')) {
      sessionStorage.setItem('cg_login_next', nextParam);
    }
  }, [nextParam]);

  useEffect(() => {
    if (user) {
      const next = sessionStorage.getItem('cg_login_next');
      sessionStorage.removeItem('cg_login_next');
      // The rest of the site is for staff and sends a student back here.
      navigate(next || (user.role === 'student' ? '/my-lesson' : '/'), { replace: true });
    }
  }, [user, navigate]);

  // Check first-run, then load public config (Google client ID)
  useEffect(() => {
    async function init() {
      try {
        const { needsSetup } = await api.get('/auth/setup-status');
        if (needsSetup) { navigate('/setup', { replace: true }); return; }
      } catch { /* DB might not be ready yet; stay on login */ }

      try {
        const cfg = await api.get('/auth/public-config');
        setGoogleClientId(cfg.googleClientId || null);
      } catch { /* Google not configured */ }

      setConfigLoaded(true);
    }
    init();
  }, [navigate]);

  const oauthError = searchParams.get('error');

  async function handleLocalLogin(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token } = await api.post('/auth/login', { email, password });
      await login(token);
      const next = sessionStorage.getItem('cg_login_next');
      sessionStorage.removeItem('cg_login_next');
      navigate(next || '/', { replace: true });
    } catch (err) {
      setError(err.message || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-700 to-primary-900 p-4">
      <div className="bg-white rounded-2xl shadow-2xl p-10 w-full max-w-sm">
        <div className="text-center mb-8">
          <img src={logo} alt="ClassGuard" className="w-48 h-auto mx-auto mb-2" />
          <p className="text-slate-500 text-sm">School internet safety &amp; classroom management</p>
        </div>

        {oauthError && (
          <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
            {oauthError === 'insufficient_role' ? 'Your account does not have access.'
              : oauthError === 'session_expired' ? 'Your session has expired. Please sign in again. Anything you were in the middle of saving was not saved.'
              : oauthError}
          </div>
        )}

        {/* Local login form */}
        <form onSubmit={handleLocalLogin} className="space-y-3 mb-5">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={e => setEmail(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              placeholder="admin@school.org"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          {error && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-primary-600 text-white text-sm font-semibold
                       hover:bg-primary-700 disabled:opacity-50 transition-colors"
          >
            {loading ? 'Signing In…' : 'Sign In'}
          </button>
        </form>

        {/* Google OAuth button — only shown when a client ID is configured */}
        {configLoaded && googleClientId && (
          <>
            <div className="flex items-center gap-3 my-4">
              <div className="flex-1 border-t border-slate-200" />
              <span className="text-xs text-slate-400">or</span>
              <div className="flex-1 border-t border-slate-200" />
            </div>

            <a
              href={googleSignInUrl(googleClientId)}
              className="flex items-center justify-center gap-3 w-full px-4 py-2.5 border-2 border-slate-200
                         rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <GoogleLogo />
              Sign in with Google
            </a>

            <p className="mt-4 text-center text-xs text-slate-400">
              Use your school Google Workspace account
            </p>
          </>
        )}
      </div>
    </div>
  );
}
