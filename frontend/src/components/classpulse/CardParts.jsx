import SlideBox, { Drawing } from './SlideBox';

// How many students know a card
export function KnownBar({ known, of, large }) {
  return (
    <span className={`flex items-center gap-3 ${large ? 'text-xl' : 'text-sm'}`}>
      <span className={`flex-1 min-w-16 rounded-full bg-slate-200 overflow-hidden ${large ? 'h-4' : 'h-2 max-w-40'}`}>
        <span className="block h-full rounded-full bg-primary-600 transition-all duration-500" style={{ width: `${of ? Math.min(100, known / of * 100) : 0}%` }} />
      </span>
      <span className="text-slate-800 whitespace-nowrap">{known} of {of}</span>
    </span>
  );
}

// A student's example for a card: words or a drawing
export function CardExample({ example, large }) {
  return example.drawing
    ? <SlideBox alt="An example that a student drew">{height => <Drawing items={example.drawing.items} height={height} />}</SlideBox>
    : <p className={`p-3 text-slate-900 break-words ${large ? 'text-2xl' : 'text-base'}`}>{example.words}</p>;
}
