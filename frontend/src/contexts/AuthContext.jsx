import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../lib/api';
import { can as userCan, canHere as userCanHere } from '../lib/access';

const AuthContext = createContext(null);

function decodeJWT(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser]     = useState(null);
  const [loading, setLoading] = useState(true);

  // Hydrate from localStorage on mount
  useEffect(() => {
    const token = localStorage.getItem('cg_token');
    if (token) {
      const payload = decodeJWT(token);
      if (payload) {
        // Fetch full user profile from backend. Bounded — a stalled request
        // here (waking laptop, dead Wi-Fi) otherwise pins the route guard on
        // "Loading…" forever with no way back to the login screen.
        api.get('/auth/me', { signal: AbortSignal.timeout(15000) })
          .then(setUser)
          .catch(() => { localStorage.removeItem('cg_token'); })
          .finally(() => setLoading(false));
      } else {
        localStorage.removeItem('cg_token');
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  }, []);

  // Roles can change while someone is signed in. Check again when they come back
  // to the tab, at most once a minute, so the menu matches what they can open.
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    let checkedAt = Date.now();
    const onFocus = () => {
      if (Date.now() - checkedAt < 60_000) return;
      checkedAt = Date.now();
      api.get('/auth/me')
        .then(next => setUser(prev => (prev && JSON.stringify(prev) !== JSON.stringify(next) ? next : prev)))
        .catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [signedIn]);

  // can('dhcp.edit') — for showing or hiding one control. The API enforces it.
  const can = useCallback((permission) => userCan(user, permission), [user]);

  // The same, also for a role limited to some schools or OUs. Only for what the API
  // lets such a role do with the people in them.
  const canHere = useCallback((permission) => userCanHere(user, permission), [user]);

  const login = useCallback(async (token) => {
    localStorage.setItem('cg_token', token);
    const profile = await api.get('/auth/me');
    setUser(profile);
    return profile;
  }, []);

  const refreshUser = useCallback(async () => {
    const profile = await api.get('/auth/me');
    setUser(profile);
    return profile;
  }, []);

  const logout = useCallback(async () => {
    // Signing out while viewing as a teacher ends the administrator's sign-in too.
    const own = localStorage.getItem('cg_admin_token');
    if (own) {
      await api.post('/impersonation/end', {}).catch(() => {});
      localStorage.setItem('cg_token', own);
    }
    await api.delete('/auth/logout').catch(() => {});
    localStorage.removeItem('cg_token');
    localStorage.removeItem('cg_admin_token');
    setUser(null);
  }, []);

  // Stashes the admin's own token under a separate key before swapping
  // cg_token for the short-lived impersonation token, so "exit" can restore
  // it without a re-login. Survives a page reload -- cg_admin_token is
  // still there, and re-hydrating cg_token (the impersonation token) on
  // mount naturally re-shows the banner via /auth/me's impersonatedBy field.
  const startImpersonation = useCallback(async (teacherId) => {
    const { token } = await api.post(`/impersonation/${teacherId}/start`, {});
    localStorage.setItem('cg_admin_token', localStorage.getItem('cg_token'));
    localStorage.setItem('cg_token', token);
    const profile = await api.get('/auth/me');
    setUser(profile);
    return profile;
  }, []);

  const endImpersonation = useCallback(async () => {
    await api.post('/impersonation/end', {}).catch(() => {});
    const adminToken = localStorage.getItem('cg_admin_token');
    localStorage.removeItem('cg_admin_token');
    if (adminToken) {
      localStorage.setItem('cg_token', adminToken);
      const profile = await api.get('/auth/me');
      setUser(profile);
      return profile;
    }
    localStorage.removeItem('cg_token');
    setUser(null);
    return null;
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, can, canHere, login, logout, refreshUser, startImpersonation, endImpersonation }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
