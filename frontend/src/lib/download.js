const BASE = import.meta.env.VITE_API_URL || '';

// Saves a file from the API. It needs the signed-in user's token, so a plain
// link would get a 401.
export async function downloadFile(path, filename) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}` },
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
