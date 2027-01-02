const REDIRECT_URI = `${window.location.origin}/auth/callback`;

// Comes back from Google and is checked in AuthCallback, so that a link from
// someone else can't sign this browser in to their account.
function signInState() {
  let state = sessionStorage.getItem('cg_login_state');
  if (!state) {
    state = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem('cg_login_state', state);
  }
  return state;
}

export function googleSignInUrl(clientId) {
  const params = new URLSearchParams({
    client_id:     clientId,
    redirect_uri:  REDIRECT_URI,
    response_type: 'code',
    scope:         'openid email profile',
    access_type:   'offline',
    prompt:        'select_account',
    state:         signInState(),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}
