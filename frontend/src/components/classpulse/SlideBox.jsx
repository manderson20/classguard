import { useState } from 'react';
import { INK, markerColor } from '../../lib/pulseKinds';
import { useAuthedImage } from '../AuthedImage';

// Positions on a slide are thousandths of its width, down as well as across.
const BLANK = 9 / 16;

// The picture of a slide. Load it once, and give it to every SlideBox that shows it.
// Browsers keep a picture for a day, so a new one needs another address.
// session_id: the slide as it was in that lesson.
export const pictureOf = page => (page?.image_url ? `/api/v1/${page.session_id ? `lesson-notes/${page.session_id}/slide` : 'classpulse/slide-image'}/${page.id}?v=${encodeURIComponent(page.image_url.split('/').at(-1))}` : null);
export const useSlidePicture = page => useAuthedImage(pictureOf(page));

// The slide with something on it. Without a picture it is a white sheet.
// fits: what else has to be on the screen with it, such as "18rem", so that nobody
// has to scroll past a slide that they draw on.
// children: height => what goes on top, with the height in thousandths of the width.
export default function SlideBox({ picture, alt = '', className = '', boxRef, fits, children, ...rest }) {
  const [ratio, setRatio] = useState(null);
  const wait = picture && !picture.failed && !ratio;
  return (
    <div ref={boxRef} {...rest} style={fits && { maxWidth: `max(17rem, calc((100dvh - ${fits}) / ${ratio || BLANK}))`, marginInline: 'auto' }} className={`relative bg-white overflow-hidden ${className}`}>
      {picture?.url
        ? <img src={picture.url} alt={alt} draggable={false} className="block w-full select-none" onLoad={e => setRatio(e.target.naturalHeight / e.target.naturalWidth)} />
        : <div className={`aspect-video ${wait ? 'animate-pulse bg-slate-100' : ''}`} />}
      {!wait && children?.(1000 * (ratio || BLANK))}
    </div>
  );
}

export function Drawing({ items = [], height }) {
  return (
    <svg viewBox={`0 0 1000 ${height}`} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
      {items.map((item, i) => item.p ? (
        <polyline key={i} points={(item.p.length === 2 ? [...item.p, ...item.p] : item.p).join(' ')}
          fill="none" stroke={INK[item.c]?.[1]} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <text key={i} x={item.x} y={item.y} fontSize="36" fontWeight="700" fill={INK[item.c]?.[1]}
          stroke="#fff" strokeWidth="6" strokeLinejoin="round" paintOrder="stroke" dominantBaseline="middle">{item.t}</text>
      ))}
    </svg>
  );
}

const DOT = 'block w-6 h-6 rounded-full border-[3px] border-white shadow-[0_0_0_1.5px_rgb(15_23_42/.45)] flex-shrink-0';
export const Dot = ({ index, small }) => <span className={`${DOT} ${small ? 'w-4! h-4! border-2!' : ''}`} style={{ background: markerColor(index) }} />;

// Centers what is in it on a spot of the slide
export const spot = ({ x, y }, height) => ({ left: `${x / 10}%`, top: `${Math.min(100, y / height * 100)}%` });
export const MarkerLabel = ({ children, left }) => children
  ? <span className={`absolute top-1/2 -translate-y-1/2 ${left ? 'right-full mr-1' : 'left-full ml-1'} rounded bg-white/90 px-1.5 py-0.5 text-sm font-semibold text-slate-900 whitespace-nowrap`}>{children}</span>
  : null;
