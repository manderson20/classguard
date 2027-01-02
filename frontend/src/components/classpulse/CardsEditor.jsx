import { useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiClipboardTextOutline, mdiPlus, mdiVolumeHigh } from '@mdi/js';
import api from '../../lib/api';
import readList from '../../lib/cardList';
import useSpeech, { LANGUAGES } from '../../lib/speech';
import useAutosave from '../../lib/useAutosave';
import Modal from '../Modal';
import RowMenu from '../page/RowMenu';
import { KnownBar } from './CardParts';

const MAX = 200;
let made = 0;
const row = card => ({ key: card.id || `new-${made += 1}`, term: '', meaning: '', ...card });

function PasteList({ room, onAdd, onClose }) {
  const [text, setText] = useState('');
  const cards = readList(text);
  const without = cards.filter(c => !c.meaning).length;
  return (
    <Modal title="Paste a List" wide onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="button" disabled={!cards.length || cards.length > room} onClick={() => onAdd(cards)} className="btn-primary">{cards.length === 1 ? 'Add 1 Card' : `Add ${cards.length || ''} Cards`}</button>
      </>
    )}>
      <label>
        <span className="block text-sm text-slate-700 mb-2">Copy two columns from a Google Sheet, or type one card in each line, such as <strong>Rain: water that falls</strong>.</span>
        <textarea autoFocus rows={7} value={text} onChange={e => setText(e.target.value)} className="input" aria-label="Terms and meanings" />
      </label>
      {cards.length > room && <p role="alert" className="text-sm text-red-700 mt-2">A set can have {MAX} cards. There is room for {room} more.</p>}
      {without > 0 && <p className="text-sm text-amber-800 mt-2">{without} {without === 1 ? 'line has' : 'lines have'} no meaning. You can add it afterwards.</p>}
      {cards.length > 0 && (
        <div className="table-card table-stack mt-4 max-h-60 overflow-y-auto">
          <table><thead><tr><th>Term</th><th>Meaning</th></tr></thead>
            <tbody>{cards.slice(0, 50).map((c, i) => <tr key={i}><td className="font-medium text-slate-900">{c.term}</td><td data-label="Meaning">{c.meaning || '—'}</td></tr>)}</tbody></table>
        </div>
      )}
    </Modal>
  );
}

function Language({ label, value, onChange }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-slate-700">{label}
      <select value={value} onChange={e => onChange(e.target.value)} className="input w-auto!">{LANGUAGES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
    </label>
  );
}

// The cards of a set. They save by themselves.
export default function CardsEditor({ lesson, onCount }) {
  const [cards, setCards] = useState(() => (lesson.cards.length ? lesson.cards : [{}, {}, {}]).map(row));
  const [languages, setLanguages] = useState({ term_language: lesson.term_language, meaning_language: lesson.meaning_language });
  const [pasting, setPasting] = useState(false);
  const newest = useRef(cards);
  const list = useRef(null);
  const speak = useSpeech();
  const last = lesson.last_time;

  const { touch, state } = useAutosave(async () => {
    const sent = newest.current.filter(c => c.term.trim() || c.meaning.trim());
    const saved = await api.put(`/classpulse/lessons/${lesson.id}/cards`, { cards: sent.map(({ id, term, meaning }) => ({ id, term, meaning })) });
    const ids = new Map(sent.map((c, i) => [c.key, saved[i]?.id]));
    newest.current = newest.current.map(c => (ids.get(c.key) ? { ...c, id: ids.get(c.key) } : c));
    setCards(newest.current);
    onCount(saved.length);
  }, 'The cards');

  const change = next => { newest.current = next; setCards(next); touch(); };
  const edit = (key, name) => e => change(newest.current.map(c => (c.key === key ? { ...c, [name]: e.target.value } : c)));
  const move = (i, step) => { const next = [...newest.current]; [next[i], next[i + step]] = [next[i + step], next[i]]; change(next); };
  const add = () => {
    change([...newest.current, row({})]);
    setTimeout(() => list.current?.querySelector('tr:last-child input')?.focus());
  };
  const language = name => value => {
    setLanguages(l => ({ ...l, [name]: value }));
    api.put(`/classpulse/lessons/${lesson.id}`, { [name]: value });
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mb-4">
        <button type="button" onClick={() => setPasting(true)} className="btn-secondary"><Icon path={mdiClipboardTextOutline} size={0.7} />Paste a List</button>
        <Language label="Terms are in" value={languages.term_language} onChange={language('term_language')} />
        <Language label="Meanings are in" value={languages.meaning_language} onChange={language('meaning_language')} />
        <span role="status" className="ml-auto text-sm text-slate-500">{{ saved: 'Saved', saving: 'Saving…', failed: 'Not saved' }[state]}</span>
      </div>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th className="w-10"><span className="sr-only">Number</span></th><th>Term</th><th className="md:w-1/2">Meaning</th>{last && <th>Students Who Know It</th>}<th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody ref={list}>
            {cards.map((c, i) => {
              const say = speak(c.term, languages.term_language);
              return (
                <tr key={c.key} className="relative">
                  <td className="text-slate-500 max-md:hidden!">{i + 1}</td>
                  <td className="max-md:pr-14!"><input value={c.term} maxLength={200} onChange={edit(c.key, 'term')} aria-label={`Term ${i + 1}`} placeholder="Term" className="input font-medium" /></td>
                  <td><input value={c.meaning} maxLength={500} onChange={edit(c.key, 'meaning')} aria-label={`Meaning ${i + 1}`} placeholder="Meaning" className="input"
                    onKeyDown={e => { if (e.key === 'Enter' && i === cards.length - 1 && cards.length < MAX) add(); }} /></td>
                  {last && <td data-label="Students Who Know It">{c.id && last.known[c.id] !== undefined ? <KnownBar known={last.known[c.id]} of={last.students} /> : '—'}</td>}
                  <td className="text-right whitespace-nowrap md:w-px max-md:absolute! max-md:right-2 max-md:top-2">
                    {say && <button type="button" onClick={say} aria-label={`Read ${c.term} aloud`} title="Read aloud" className="p-2 text-slate-600 hover:text-slate-900 max-md:hidden!"><Icon path={mdiVolumeHigh} size={0.85} /></button>}
                    <RowMenu label={c.term || `Card ${i + 1}`} items={[
                      { label: 'Move Up', disabled: !i, onClick: () => move(i, -1) },
                      { label: 'Move Down', disabled: i === cards.length - 1, onClick: () => move(i, 1) },
                      { label: 'Delete', danger: true, onClick: () => change(newest.current.filter(x => x.key !== c.key)) },
                    ]} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" onClick={add} disabled={cards.length >= MAX} className="btn-secondary mt-4"><Icon path={mdiPlus} size={0.7} />Add a Card</button>
      {pasting && <PasteList room={MAX - cards.filter(c => c.term || c.meaning).length} onClose={() => setPasting(false)}
        onAdd={added => { change([...newest.current.filter(c => c.term || c.meaning), ...added.map(row)]); setPasting(false); }} />}
    </div>
  );
}
