// Where the address of a test really leads. Teachers paste short links (forms.gle)
// and links that send the student on, and only the address itself is allowed
// while the lock is on (rules.js), so the page it leads to has to be known.
const KEY = 'cg_lockdown_final'; // { from, to }

export async function followTest(policy) {
  const from = policy?.mode === 'lockdown' && policy.lockdownTargetUrl;
  if (!from) return policy;
  const { [KEY]: known } = await chrome.storage.local.get(KEY);
  if (known?.from === from) return { ...policy, lockdownFinalUrl: known.to };
  const to = await finalAddress(from);
  if (!to) return policy; // tried again at the next sync
  await chrome.storage.local.set({ [KEY]: { from, to } });
  return { ...policy, lockdownFinalUrl: to };
}

// HEAD, because opening some tests already starts them.
async function finalAddress(address) {
  try {
    const res = await fetch(address, { method: 'HEAD', credentials: 'include', signal: AbortSignal.timeout(5000) });
    return testBehindSignIn(res.url);
  } catch {
    return null;
  }
}

// Google's sign-in page says which page it is for.
export function testBehindSignIn(address) {
  const url = new URL(address);
  if (url.hostname !== 'accounts.google.com') return address;
  const next = url.searchParams.get('continue');
  return next && /^https?:/.test(next) ? next : null;
}
