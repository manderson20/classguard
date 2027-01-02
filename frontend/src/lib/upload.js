// Sends a file and tells how far it is (0 to 1), which fetch can't do.
// Gives { done, cancel }: done is a promise with the answer of the server.
export default function upload(path, file, onProgress) {
  const xhr = new XMLHttpRequest();
  const done = new Promise((resolve, reject) => {
    xhr.open('POST', `${import.meta.env.VITE_API_URL || ''}/api/v1${path}`);
    const token = localStorage.getItem('cg_token');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => (xhr.status < 300 ? resolve(xhr.response) : reject(new Error(xhr.response?.error || `The server didn’t take the file (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error('The connection was lost. Try again.'));
    xhr.onabort = () => reject(new Error('Canceled'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
  return { done, cancel: () => xhr.abort() };
}
