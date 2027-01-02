const BASE = import.meta.env.VITE_API_URL || '';

// Saves a file from the API. It needs the signed-in user's token, so a plain
// link would get a 401.
// body: for a file that the server makes first, sent with POST.
export async function downloadFile(path, filename, body) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
