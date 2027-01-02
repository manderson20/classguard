import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCheckCircleOutline, mdiVolumeHigh } from '@mdi/js';
import { useSocket } from '../../contexts/SocketContext';
import api from '../../lib/api';
import useSpeech from '../../lib/speech';
import Choice from '../page/Choice';
import { CardExample } from './CardParts';
import { DrawAnswer } from './SlideAnswers';

// Cards that a student doesn't know yet, one after the other. A missed card comes
// back after three others, until it is known.
function Practice({ data, onMark }) {
  const [queue, setQueue] = useState(() => data.cards.filter(c => !c.known).map(c => c.id));
  const [turned, setTurned] = useState(false);
  const speak = useSpeech();
  const total = data.cards.length;
  const left = queue.filter(id => data.cards.some(c => c.id === id));
  const card = data.cards.find(c => c.id === left[0]);

  const mark = known => {
    onMark(card.id, known);
    const rest = left.slice(1);
    if (!known) rest.splice(3, 0, card.id);
    setQueue(rest);
    setTurned(false);
  };

  const progress = (
    <div className="mb-4">
      <p className="text-sm font-medium text-slate-700 mb-1.5">{total - left.length} of {total} known</p>
      <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-primary-600 transition-all" style={{ width: `${(total - left.length) / total * 100}%` }} /></div>
    </div>
  );
  if (!card) {
    return (
      <div>{progress}
        <div className="card p-10 text-center">
          <Icon path={mdiCheckCircleOutline} size={2.2} className="text-green-600 mx-auto mb-3" />
          <h2 className="text-2xl font-bold text-slate-900 mb-5">You Know Every Card</h2>
          <button type="button" onClick={() => setQueue(data.cards.map(c => c.id))} className="btn-secondary">Go Through Them Again</button>
        </div>
      </div>
    );
  }
  const text = turned ? card.meaning || 'No meaning yet' : card.term || 'No term yet';
  const say = speak(turned ? card.meaning : card.term, turned ? data.meaning_language : data.term_language);
  return (
    <div>{progress}
      <div className="card relative">
        <button type="button" onClick={() => setTurned(x => !x)} className="w-full min-h-[max(15rem,calc(100dvh-24rem))] px-6 py-14 flex flex-col items-center justify-center gap-4 text-center rounded-xl">
          <span aria-live="polite" className={`font-bold text-slate-900 break-words max-w-full ${text.length > 60 ? 'text-2xl' : 'text-4xl'}`}>{text}</span>
          <span className="text-slate-500">{turned ? 'Tap to see the term' : 'Tap to turn over'}</span>
        </button>
        {say && <button type="button" onClick={say} aria-label="Read aloud" title="Read aloud" className="absolute top-3 right-3 w-12 h-12 rounded-full inline-flex items-center justify-center text-primary-700 hover:bg-primary-50"><Icon path={mdiVolumeHigh} size={1.2} /></button>}
        {turned && card.examples.length > 0 && (
          <div className="px-4 pb-4 grid gap-3 sm:grid-cols-2">
            {card.examples.map((e, i) => <div key={i} className="rounded-lg ring-1 ring-slate-300 overflow-hidden"><CardExample example={e} /></div>)}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 mt-4">
        <button type="button" onClick={() => mark(false)} className="btn-secondary justify-center py-4! text-base!">Still Learning</button>
        <button type="button" onClick={() => mark(true)} className="btn-primary justify-center py-4! text-base!">I Know It</button>
      </div>
      <p className="text-center text-sm text-slate-600 mt-3">Cards you miss come back until you know them.</p>
    </div>
  );
}

// A student writes or draws an example for a card, and then for another one.
function Examples({ data, onSend }) {
  const [id, setId] = useState(data.write_first || data.cards[0]?.id);
  const card = data.cards.find(c => c.id === id) || data.cards[0];
  const [how, setHow] = useState('write');
  const [words, setWords] = useState('');
  const [drawing, setDrawing] = useState(null);
  const [sending, setSending] = useState(false);
  const [again, setAgain] = useState(false); // changing one that was handed in
  if (!card) return null;
  const open = card => { setId(card.id); setWords(''); setDrawing(null); setAgain(false); };
  const next = data.cards.find(c => c.id === data.write_first) || data.cards.find(c => !c.mine);

  const send = async () => {
    setSending(true);
    const ok = await onSend(card.id, how === 'draw' ? { drawing } : { words });
    setSending(false);
    if (ok) setAgain(false);
  };

  return (
    <section className="card p-4 sm:p-5">
      <h2 className="text-2xl font-bold text-slate-900 break-words">{card.term}</h2>
      {card.meaning && <p className="text-base text-slate-700 mt-1">{card.meaning}</p>}
      {card.mine && !again ? (
        <>
          <div className="rounded-lg ring-1 ring-slate-300 overflow-hidden my-4 max-w-md"><CardExample example={card.mine} /></div>
          <p className="inline-flex items-center gap-2 font-semibold text-green-800"><Icon path={mdiCheckCircleOutline} size={0.9} />Handed In</p>
          <div className="flex flex-wrap gap-3 mt-4">
            {next && <button type="button" onClick={() => open(next)} className="btn-primary">Do Another Card</button>}
            <button type="button" onClick={() => { setAgain(true); setHow(card.mine.drawing ? 'draw' : 'write'); setWords(card.mine.words || ''); setDrawing(card.mine.drawing); }} className="btn-secondary">Change My Example</button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 my-4">
            <p className="font-medium text-slate-800">Give an example.</p>
            {data.drawing_allowed && <Choice label="How you answer" options={[['write', 'Write'], ['draw', 'Draw']]} value={how} onChange={setHow} />}
          </div>
          {how === 'draw' && data.drawing_allowed
            ? <DrawAnswer picture={null} alt="" value={drawing} onChange={setDrawing} />
            : <textarea value={words} maxLength={200} rows={3} onChange={e => setWords(e.target.value)} aria-label="Your example" className="input resize-none text-base!" />}
          <button type="button" onClick={send} disabled={sending || (how === 'draw' ? !drawing : !words.trim())} className="btn-primary w-full justify-center py-3! text-base! mt-4">{sending ? 'Sending…' : 'Hand In'}</button>
        </>
      )}
    </section>
  );
}

// A set of flashcards as a student sees it
export default function CardsPlayer({ sessionId, onEnded }) {
  const { socket } = useSocket();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const read = useCallback(() => api.get(`/classpulse/sessions/${sessionId}/cards`)
    .then(d => { if (d.ended) onEnded(); else setData(d); }).catch(() => {}), [sessionId, onEnded]);
  useEffect(() => {
    read();
    const poll = setInterval(read, 15_000); // for a connection that was lost without a sign
    const shown = () => { if (!document.hidden) read(); };
    document.addEventListener('visibilitychange', shown);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', shown); };
  }, [read]);
  useEffect(() => {
    if (!socket) return;
    socket.on('classpulse:cards_step', read);
    socket.on('connect', read);
    return () => { socket.off('classpulse:cards_step', read); socket.off('connect', read); };
  }, [socket, read]);

  const send = async (method, path, body) => {
    try {
      await api[method](`/classpulse/sessions/${sessionId}/cards/${path}`, body);
      setError(null);
      return true;
    } catch (e) {
      setError(e.message || 'That wasn’t saved. Check the connection, then try again.');
      return false;
    }
  };

  if (!data) return <p className="text-center text-slate-500 py-10">Loading…</p>;
  if (!data.cards.length) return <p className="card p-8 text-center text-slate-600 max-w-xl mx-auto">There are no cards in this set yet.</p>;
  return (
    <div className="max-w-2xl mx-auto w-full">
      {data.step === 'examples'
        ? <Examples data={data} onSend={async (id, example) => { const ok = await send('put', `${id}/example`, example); if (ok) await read(); return ok; }} />
        : <Practice data={data} onMark={(id, known) => send('post', id, { known })} />}
      {error && <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 mt-4">{error}</p>}
    </div>
  );
}
