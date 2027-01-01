import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

// Adds one of this school's own website categories. Needs "Categories" (Edit).
export default function AddCategory({ onAdded }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () => api.post('/categories', { name }),
    onSuccess: async (c) => {
      for (const key of ['categories', 'category-import-options', 'import-policies']) await qc.invalidateQueries({ queryKey: [key] });
      setOpen(false);
      setName('');
      onAdded?.(c);
    },
  });
  if (!open) return <button type="button" className="btn-secondary text-sm" onClick={() => { add.reset(); setOpen(true); }}>Add a Category</button>;
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (name.trim()) add.mutate(); }}>
      <input autoFocus className="input !w-56" maxLength={60} placeholder="Category name" aria-label="Category name" value={name} onChange={e => setName(e.target.value)} />
      <button className="btn-primary text-sm" disabled={!name.trim() || add.isPending}>{add.isPending ? 'Adding…' : 'Add'}</button>
      <button type="button" className="btn-secondary text-sm" onClick={() => setOpen(false)}>Cancel</button>
      <span className="text-xs text-slate-500">It belongs to this server and isn’t blocked until a policy blocks it.</span>
      {add.error && <span role="alert" className="text-sm text-red-700 basis-full">{add.error.message}</span>}
    </form>
  );
}
