import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { downloadFile } from '../../lib/download';
import { many } from '../../lib/filters';
import Modal from '../Modal';
import RowMenu from '../page/RowMenu';
import EmptyRow from '../page/EmptyRow';

export const longDate = day => new Date(`${day}T12:00:00`).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });

export const askToReplace = name => ask({
  title: `Replace the Card of ${name}?`, action: 'Replace Card',
  text: 'The old card stops working right away, and iPads that are signed in with it are signed out. Print the new one afterwards.',
});

// The cards that the students of a class sign in with on iPads.
export default function StudentCardsModal({ classId, onClose }) {
  const qc = useQueryClient();
  const [chosen, setChosen] = useState([]);
  const { data, error } = useQuery({ queryKey: ['class-cards', classId], queryFn: () => api.get(`/student-cards/class/${classId}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['class-cards', classId] });
  const print = useMutation({
    mutationFn: ids => downloadFile(`/student-cards/class/${classId}/print`, 'student-cards.pdf', ids.length ? { student_ids: ids } : {}),
    onSettled: refresh,
  });
  const replace = useMutation({ mutationFn: id => api.post(`/student-cards/student/${id}/replace`, {}), onSettled: refresh });
  const students = data?.students || [];
  const problem = error || print.error || replace.error;
  const toggle = id => setChosen(list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]));

  return (
    <Modal title="Student Cards" wide onClose={onClose} footer={(
      <button type="button" className="btn-primary" disabled={!students.length || print.isPending} onClick={() => print.mutate(chosen)}>
        {print.isPending ? 'Making the Cards…' : chosen.length ? `Print ${many(chosen.length, 'Card')}` : 'Print All Cards'}
      </button>
    )}>
      <p className="text-sm text-slate-600 mb-4">
        Students hold their card up to the camera on the My Lesson page of an iPad. {data && <>Cards work until {longDate(data.ends_on)}.</>} Printing again doesn’t change a card.
      </p>
      {problem && <p role="alert" className="text-sm text-red-700 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Student</th><th>Card</th><th>Last Used</th><th /></tr></thead>
          <tbody>
            {students.map(s => (
              <tr key={s.id}>
                <td>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={chosen.includes(s.id)} onChange={() => toggle(s.id)} />
                    <span className="font-medium text-slate-900">{s.name}</span>
                  </label>
                </td>
                <td data-label="Card">{s.has_card ? `Since ${new Date(s.created_at).toLocaleDateString()}` : <span className="text-slate-500">Not Made Yet</span>}</td>
                <td data-label="Last Used">{s.last_used_at ? new Date(s.last_used_at).toLocaleDateString() : <span className="text-slate-500">Never</span>}</td>
                <td>
                  {s.has_card && <RowMenu label={s.name} items={[
                    { label: 'Print This Card', onClick: () => print.mutate([s.id]) },
                    { label: 'Replace Card', danger: true, onClick: async () => { if (await askToReplace(s.name)) replace.mutate(s.id); } },
                  ]} />}
                </td>
              </tr>
            ))}
            {!students.length && <EmptyRow loading={!data && !error} columns={4}>No students in this class</EmptyRow>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
