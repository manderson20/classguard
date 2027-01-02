import { useState } from 'react';
import { Icon } from '@mdi/react';
import api from '../../lib/api';
import { KINDS } from '../../lib/pulseKinds';
import Modal from '../Modal';
import { firstOptions, Options } from './QuestionEditor';

const ASK = ['multiple_choice', 'true_false', 'poll', 'short_answer', 'number', 'draw'];

// One question without making a lesson first. onReady gets the lesson it was put in,
// which is then started like every other.
export default function QuickQuestionModal({ onReady, onClose }) {
  const [kind, setKind] = useState('multiple_choice');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState(() => firstOptions('multiple_choice'));
  const [state, setState] = useState({});
  const choose = next => { setKind(next); setOptions(old => firstOptions(next, kind === 'true_false' ? [] : old)); };
  const go = async () => {
    setState({ busy: true });
    try {
      const { id } = await api.post('/classpulse/quick-question', { question_type: kind, prompt, options: options.map(({ text, is_correct }) => ({ text, is_correct })) });
      await onReady({ id, title: prompt.trim() });
    } catch (e) { setState({ error: e.message }); }
  };
  return (
    <Modal title="Ask One Question" wide onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={state.busy || !prompt.trim()} onClick={go}>{state.busy ? 'One Moment…' : 'Next'}</button>
      </>
    )}>
      <div role="group" aria-label="Students answer by" className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-5">
        {KINDS.filter(k => ASK.includes(k.value)).map(k => (
          <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => choose(k.value)} className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 min-h-11 text-sm font-medium text-left ${kind === k.value ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-slate-300 text-slate-800 hover:border-slate-400'}`}><Icon path={k.icon} size={0.8} className="flex-shrink-0" />{k.label}</button>
        ))}
      </div>
      <label className="block mb-4"><span className="label">Question</span><textarea autoFocus rows={2} maxLength={2000} className="input resize-y" value={prompt} onChange={e => setPrompt(e.target.value)} /></label>
      {options.length > 0 && <Options kind={kind} options={options} onChange={setOptions} />}
      <p className="text-sm text-slate-600 mt-4">It earns no points, and isn’t kept in your library. The answers stay in the session history.</p>
      {state.error && <p role="alert" className="text-sm text-red-700 mt-3">{state.error}</p>}
    </Modal>
  );
}
