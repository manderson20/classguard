import api from '../../lib/api';
import { tell } from '../../lib/ask';
import Choice from '../page/Choice';
import { CardExample, KnownBar } from './CardParts';

// Flashcards while the class works with them, on the teacher's page.
export function CardsBoard({ sessionId, cards, joined, onChange }) {
  const post = (path, body) => api.post(`/classpulse/sessions/${sessionId}/${path}`, body).then(onChange, e => tell('That didn’t work', e.message));
  const writing = cards.step === 'examples';
  const written = cards.list.filter(c => c.examples.length);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Choice label="What students do" options={[['practice', 'Practice the Cards'], ['examples', 'Write Examples']]} value={cards.step} onChange={step => post('cards-step', { step })} />
        <p className="text-sm text-slate-600">{writing ? 'Students write or draw an example for a card.' : 'Students turn the cards over and mark the ones they know.'}</p>
      </div>
      {!writing && <CardsTable cards={cards.list} of={joined} />}
      {(writing || written.length > 0) && (
        <section>
          <h2 className="text-lg font-bold text-slate-900">Examples</h2>
          <p className="text-sm text-slate-600 mb-3">Put good ones on the card. The class then sees them on the back of it, without the name.</p>
          {!written.length && <p className="card p-8 text-center text-sm text-slate-500">No examples yet</p>}
          <div className="space-y-5">
            {written.map(c => (
              <div key={c.id}>
                <h3 className="font-semibold text-slate-900 mb-2">{c.term}</h3>
                <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
                  {c.examples.map(e => (
                    <figure key={e.id} className={`card overflow-hidden flex flex-col ${e.shown ? 'ring-2 ring-primary-600' : ''}`}>
                      <div className="flex-1"><CardExample example={e} /></div>
                      <figcaption className="border-t border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="text-slate-700 truncate">{e.name}</span>
                        <button type="button" onClick={() => post(`examples/${e.id}`, { shown: !e.shown })} className="font-medium text-primary-700 hover:underline pointer-coarse:min-h-11">{e.shown ? 'Take off the Card' : 'Put on the Card'}</button>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export function CardsTable({ cards, of }) {
  return (
    <div className="table-card table-stack">
      <table>
        <thead><tr><th>Card</th><th>Students Who Know It</th><th>Missed It at Least Once</th></tr></thead>
        <tbody>
          {cards.map(c => (
            <tr key={c.id}>
              <td><span className="block font-medium text-slate-900">{c.term}</span>{c.meaning}</td>
              <td data-label="Students Who Know It"><KnownBar known={c.known} of={of} /></td><td data-label="Missed It at Least Once">{c.missed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The same on the class screen: no names, and only examples the teacher chose.
export function CardsOnScreen({ cards, joined }) {
  const shown = cards.list.filter(c => c.examples.some(e => e.shown));
  const box = 'bg-white rounded-3xl shadow-sm border border-slate-200 px-5 sm:px-8 py-6';
  return (
    <>
      {cards.step === 'practice' && (
        <section className={box}>
          <h2 className="text-3xl font-bold text-slate-800 mb-5">Who Knows What</h2>
          <div className="grid lg:grid-cols-2 gap-x-10 gap-y-4">
            {cards.list.map(c => <div key={c.id}><p className="text-xl font-semibold text-slate-700 mb-1">{c.term}</p><KnownBar known={c.known} of={joined} large /></div>)}
          </div>
        </section>
      )}
      {cards.step === 'examples' && !shown.length && <section className={`${box} text-center`}><h2 className="text-3xl font-bold text-slate-800 py-8">Write or Draw an Example</h2></section>}
      {shown.map(c => (
        <section key={c.id} className={box}>
          <h2 className="text-3xl font-bold text-slate-800">{c.term}</h2>
          <p className="text-xl text-slate-600 mt-1 mb-4">{c.meaning}</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {c.examples.filter(e => e.shown).map(e => <div key={e.id} className="rounded-xl ring-1 ring-slate-300 overflow-hidden"><CardExample example={e} large /></div>)}
          </div>
        </section>
      ))}
    </>
  );
}
