import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';

const WARN_DAYS = 30;

// Google's certificate for Secure LDAP runs out after a few years, and Wi-Fi
// sign-in with Google accounts stops with it. Shown when that is close; with
// `always`, the date is shown before then too.
export default function LdapCertificateNotice({ always = false }) {
  const { data } = useQuery({
    queryKey: ['ldap-certificate'],
    queryFn:  () => api.get('/radius/ldap/certificate'),
    retry:    false, // people without access to RADIUS don't see it
  });
  if (!data?.expires_at) return null;

  const date = new Date(data.expires_at).toLocaleDateString([], { dateStyle: 'long' });
  const days = Math.floor((new Date(data.expires_at) - Date.now()) / 86_400_000);
  if (days >= WARN_DAYS) {
    return always ? <div className="text-xs text-slate-400">Google's certificate is valid until {date}.</div> : null;
  }
  return (
    <div className={`text-sm px-4 py-3 rounded-lg border ${days < 7 ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
      <strong>{days < 0 ? `Google's certificate for Wi-Fi sign-in expired on ${date}.` : `Google's certificate for Wi-Fi sign-in expires on ${date}.`}</strong>{' '}
      {days < 0 ? 'Nobody can join Wi-Fi with a Google account until it is replaced.' : 'After that, nobody can join Wi-Fi with a Google account.'}{' '}
      Make a new one in Google Admin and upload it under{' '}
      <a href="/admin/integrations/google/secure-ldap" className="underline font-medium">Integrations › Google Workspace › Secure LDAP</a>.
    </div>
  );
}
