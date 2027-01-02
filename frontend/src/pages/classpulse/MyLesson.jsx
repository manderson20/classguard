import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiCardAccountDetailsOutline, mdiCheckCircleOutline } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import api from '../../lib/api';
import { googleSignInUrl } from '../../lib/googleSignIn';
import { cardInAddress, thisIpad } from '../../lib/myLesson';
import { dueText } from '../../components/classpulse/RunControls';
import LookBack from '../../components/classpulse/LookBack';
import CardScanner from '../../components/classpulse/CardScanner';
import GoogleLogo from '../../components/GoogleLogo';
import StudentJoin from './StudentJoin';
import logo from '../../assets/logo.png';

const IDLE_MS = 10 * 60_000; // a shared iPad nobody touched
const DONE_MS = 15_000;      // after the lesson, on a shared iPad
// Google's own word for what went wrong, such as access_denied, says nothing to a child
const said = error => (error && !error.includes(' ') ? 'That didn’t work. Try again.' : error);

// The page behind the My Lesson icon on students' iPads. A signed-in student just
// waits here, and the class's lesson opens by itself.
export default function MyLesson() {
  const { user, loading, login } = useAuth();
  const [ipad] = useState(thisIpad);
  const [card, setCard] = useState(cardInAddress);
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useHomeScreenIcon();

  const signOut = useCallback(async () => {
    await api.post('/my-lesson/sign-out', {}).catch(() => {});
    localStorage.removeItem('cg_token');
    window.location.replace('/my-lesson'); // nothing of this child stays on the page
  }, []);

  const withCard = useCallback(async (code) => {
    setBusy(true);
    setError(null);
    try {
      const { token } = await api.post('/my-lesson/card', { code, ...ipad });
      setParams({}, { replace: true });
      await login(token);
    } catch (e) {
      setError(e.message);
      setTimeout(() => setBusy(false), 2500); // time to read it and take the card away
      return;
    }
    setBusy(false);
  }, [ipad, login, setParams]);

  // A card that was opened with the Camera app signs in whoever holds it
  useEffect(() => {
    if (!card || loading) return;
    setCard(null);
    if (!user || user.role === 'student') withCard(card);
  }, [card, loading, user, withCard]);

  if (loading || card) return <Screen><p className="text-slate-500">Loading…</p></Screen>;
  if (!user) {
    return <SignIn shared={ipad.shared} busy={busy} onCode={withCard}
      error={error || said(params.get('error')) || (params.has('ended') ? 'You were signed out.' : null)} />;
  }
  if (user.role !== 'student') {
    return (
      <Screen>
        <h1 className="text-2xl font-bold text-slate-900">My Lesson Is for Students</h1>
        <p className="text-slate-600">You are signed in as {user.full_name || user.email}. To see what students see, open this page in a private window.</p>
        <a href="/" className="btn-primary min-h-11">Go to ClassGuard</a>
      </Screen>
    );
  }
  return <Waiting key={user.id} ipad={ipad} onSignOut={signOut} />;
}

function Screen({ children }) {
  return (
    <main className="min-h-dvh bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md flex flex-col items-center gap-5 text-center">{children}</div>
    </main>
  );
}

function SignIn({ shared, busy, error, onCode }) {
  const [scanning, setScanning] = useState(shared);
  const [clientId, setClientId] = useState(null);
  useEffect(() => { if (!shared) api.get('/auth/public-config').then(c => setClientId(c.googleClientId)).catch(() => {}); }, [shared]);
  const google = () => {
    sessionStorage.setItem('cg_login_next', '/my-lesson');
    window.location.assign(googleSignInUrl(clientId));
  };
  return (
    <Screen>
      <img src={logo} alt="ClassGuard" className="w-40 h-auto" />
      <h1 className="text-3xl font-bold text-slate-900">{scanning ? 'Hold Up Your Card' : 'Sign In'}</h1>
      {scanning && <CardScanner onCode={onCode} paused={busy} />}
      <p role="status" className={`min-h-7 text-lg ${error ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
        {error || (busy ? 'One moment…' : scanning ? 'Show the square to the camera.' : '')}
      </p>
      {!shared && (
        <div className="w-full space-y-3">
          {clientId && (
            <button type="button" onClick={google} className="w-full min-h-14 flex items-center justify-center gap-3 rounded-xl border-2 border-slate-200 bg-white text-lg font-semibold text-slate-800">
              <GoogleLogo size={24} />Sign in with Google
            </button>
          )}
          {!scanning && (
            <button type="button" onClick={() => setScanning(true)} className="w-full min-h-14 flex items-center justify-center gap-3 rounded-xl bg-primary-600 text-lg font-semibold text-white">
              <Icon path={mdiCardAccountDetailsOutline} size={1.1} />Use My Card
            </button>
          )}
        </div>
      )}
    </Screen>
  );
}

function Waiting({ ipad, onSignOut }) {
  const { socket } = useSocket();
  const [me, setMe] = useState(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(null); // the code of the lesson that just ended
  const [chosen, setChosen] = useState(null); // one that stays open until a date
  const code = me?.lesson?.code || (me?.to_finish.some(l => l.code === chosen) ? chosen : null);

  // Google's sign-in lasts a few hours. This iPad stays signed in, for lessons only.
  const look = useCallback(async () => {
    try {
      if (!signedInForLessons()) {
        const { token } = await api.post('/my-lesson/stay', ipad);
        localStorage.setItem('cg_token', token);
        window.location.replace('/my-lesson'); // everything on the page uses the new one
        return;
      }
      setMe(await api.get('/my-lesson'));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [ipad]);

  useEffect(() => {
    look();
    const shown = () => { if (!document.hidden) look(); };
    const timer = setInterval(shown, 20_000);
    document.addEventListener('visibilitychange', shown);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', shown); };
  }, [look]);
  useEffect(() => {
    if (!socket) return;
    for (const event of ['my_lesson:changed', 'connect', 'disconnect']) socket.on(event, look);
    return () => { for (const event of ['my_lesson:changed', 'connect', 'disconnect']) socket.off(event, look); };
  }, [socket, look]);

  useIdle(ipad.shared, onSignOut);
  const over = useCallback(() => setDone(code), [code]);
  const finished = !!done && (!code || code === done);
  useEffect(() => {
    if (!finished || !ipad.shared) return;
    const timer = setTimeout(onSignOut, DONE_MS);
    return () => clearTimeout(timer);
  }, [finished, ipad.shared, onSignOut]);

  if (!me) return <Screen><p className="text-slate-600">{failed ? 'No connection. Trying again…' : 'Loading…'}</p></Screen>;
  const switchLabel = ipad.shared ? 'Switch Student' : `Not ${me.first_name}?`;
  if (code && code !== done) {
    return <StudentJoin key={code} code={code} mine={{ name: me.first_name, switchLabel, onSwitch: onSignOut, onOver: over, ...(code === chosen && !me.lesson && { onBack: () => setChosen(null) }) }} />;
  }
  return (
    <Screen>
      {finished ? <Icon path={mdiCheckCircleOutline} size={3} className="text-green-600" /> : <img src={logo} alt="ClassGuard" className="w-40 h-auto" />}
      <h1 className="text-4xl font-bold text-slate-900">{finished ? `All Done, ${me.first_name}!` : `Hi, ${me.first_name}!`}</h1>
      <p className="text-xl text-slate-600">{finished ? 'Thank you for your answers.' : 'Your lesson opens here.'}</p>
      {me.to_finish.length > 0 && (
        <div className="w-full space-y-3">
          {me.to_finish.map(l => (
            <button key={l.code} type="button" onClick={() => { setDone(null); setChosen(l.code); }} className="card w-full min-h-16 px-5 py-3 text-left">
              <span className="block text-lg font-bold text-slate-900">{l.title || 'Lesson'}</span>
              <span className="block text-slate-600">{l.class_name} · Open until {dueText(l.due_at)}</span>
            </button>
          ))}
        </div>
      )}
      <LookBack me={me} large />
      {failed && <p className="text-slate-600">No connection. Trying again…</p>}
      <button type="button" onClick={onSignOut} className="btn-secondary min-h-12 px-6 text-base!">{switchLabel}</button>
    </Screen>
  );
}

function signedInForLessons() {
  try {
    return !!JSON.parse(atob(localStorage.getItem('cg_token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).lessonSignIn;
  } catch { return false; }
}

// Calls onIdle when nobody touched the page for a while. By the clock, because
// timers stand still while an iPad sleeps.
function useIdle(on, onIdle) {
  useEffect(() => {
    if (!on) return;
    let last = Date.now();
    const check = () => { if (Date.now() - last > IDLE_MS) { last = Date.now(); onIdle(); } };
    const touched = () => { check(); last = Date.now(); };
    const timer = setInterval(check, 10_000);
    document.addEventListener('visibilitychange', check);
    for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, touched, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      for (const event of ['pointerdown', 'keydown']) window.removeEventListener(event, touched, true);
    };
  }, [on, onIdle]);
}

// For a teacher who adds the page to the Home Screen by hand.
function useHomeScreenIcon() {
  useEffect(() => {
    const before = document.title;
    document.title = 'My Lesson';
    const add = (tag, attributes) => document.head.appendChild(Object.assign(document.createElement(tag), attributes));
    const added = [
      add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }),
      add('meta', { name: 'apple-mobile-web-app-title', content: 'My Lesson' }),
      add('link', { rel: 'apple-touch-icon', href: '/my-lesson-icon.png' }),
    ];
    return () => { document.title = before; added.forEach(el => el.remove()); };
  }, []);
}
