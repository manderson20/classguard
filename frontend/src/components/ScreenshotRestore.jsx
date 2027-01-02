import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import api from '../lib/api';

const some = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Puts back the pictures of a .cgshots file. Only adds, so it needs no warning.
export default function ScreenshotRestore() {
  const [file, setFile] = useState(null);
  const [passphrase, setPassphrase] = useState('');
  const restore = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append('passphrase', passphrase);
      form.append('file', file);
      return api.post('/backup/screenshots/restore', form);
    },
  });
  const r = restore.data;

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-1">Restore Screenshots and Lesson Files</h2>
      <p className="text-sm text-slate-500 mb-4">Adds missing screenshots and files of ClassPulse lessons from a <code>.cgshots</code> file. Nothing is replaced or deleted. On a new server, restore the backup above first.</p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => { e.preventDefault(); restore.mutate(); }}
      >
        <div className="min-w-0 max-w-full">
          <label className="label" htmlFor="shots-file">Screenshots File</label>
          <input id="shots-file" type="file" accept=".cgshots" className="text-xs max-w-full" onChange={e => { setFile(e.target.files[0] || null); restore.reset(); }} />
        </div>
        <div>
          <label className="label" htmlFor="shots-pass">Backup Passphrase</label>
          <input id="shots-pass" type="password" autoComplete="off" className="input" value={passphrase} onChange={e => setPassphrase(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary" disabled={!file || !passphrase || restore.isPending}>
          {restore.isPending ? 'Restoring…' : 'Restore'}
        </button>
      </form>
      {restore.isPending && <p role="status" className="text-xs text-slate-500 mt-3">Keep this page open. A large file can take several minutes.</p>}
      {restore.error && (
        <p role="alert" className="text-xs text-red-700 mt-3">{restore.error.message}</p>
      )}
      {r && (
        <div role="status" className="text-xs text-green-800 bg-green-50 border border-green-200 rounded-lg p-3 mt-3">
          <p>{some(r.restored, 'screenshot was', 'screenshots were')} restored.{r.already_there > 0 && ` ${some(r.already_there, 'was', 'were')} already here.`}</p>
          {r.lesson_files > 0 && <p>{some(r.lesson_files, 'lesson file was', 'lesson files were')} restored.</p>}
          {r.no_student > 0 && (
            <p className="text-amber-900 mt-1">
              {some(r.no_student, 'was', 'were')} skipped, because this server doesn&apos;t know the student. Restore the backup or sync your students, and then try again.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
