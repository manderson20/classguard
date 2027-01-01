// The ID Google Admin knows this Chromebook by, so the server can tell which
// ones ClassGuard is working on. Chrome only gives it to an extension that the
// school installed, on a managed Chromebook, for an account of the same school.
// Everywhere else this is null.
let known = null;

export async function deviceId() {
  if (known) return known;
  try {
    known = (await chrome.enterprise.deviceAttributes.getDirectoryDeviceId()) || null;
  } catch { /* not a managed Chromebook */ }
  return known;
}
