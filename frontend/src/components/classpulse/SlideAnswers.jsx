import { useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiEraser, mdiFormatText, mdiPencil, mdiTrashCanOutline, mdiUndo } from '@mdi/js';
import { INK } from '../../lib/pulseKinds';
import SlideBox, { Dot, Drawing, MarkerLabel, spot } from './SlideBox';

// Where on the slide someone pointed, or null when it is beside it
function at(box, e) {
  const r = box.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 1000, y = (e.clientY - r.top) / r.width * 1000;
  return x < 0 || y < 0 || x > 1000 || e.clientY > r.bottom ? null : { x: Math.round(x), y: Math.round(y) };
}

const touches = ({ x, y }) => item => {
  if (!item.p) return Math.abs(item.y - y) < 30 && x > item.x - 15 && x < item.x + item.t.length * 20 + 15;
  for (let i = 0; i < item.p.length; i += 2) {
    const [ax, ay, bx, by] = [item.p[i], item.p[i + 1], item.p[i + 2] ?? item.p[i], item.p[i + 3] ?? item.p[i + 1]];
    const long = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = long ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
    if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) < 18) return true;
  }
  return false;
};

const TOOL = 'w-11 h-11 rounded-lg inline-flex items-center justify-center disabled:opacity-30';

// On an iPad, Safari would turn quick Pencil strokes into handwriting for a text
// box, or scroll. Canceling the touch is the only thing that stops both.
function useNoScroll(box, on) {
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const stop = e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, [box, on]);
}
const STILL = 'select-none [-webkit-touch-callout:none]'; // no selecting or menu on a long press

// value: { items } as the server stores them. ink: what the teacher wrote on the slide.
export function DrawAnswer({ picture, alt, value, onChange, locked, ink = [] }) {
  const box = useRef(null);
  const pointer = useRef(null); // the finger or Pencil that draws
  const pencil = useRef(false); // once there is one, a hand that rests on the screen draws nothing
  useNoScroll(box, !locked);
  const undo = useRef([]);
  const line = useRef(null);
  const [live, setLive] = useState(null);      // the line being drawn
  const [typing, setTyping] = useState(null);  // where a text goes
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(1);
  const items = value?.items || [];

  const set = next => { undo.current.push(items); onChange(next.length ? { items: next } : null); };
  const erase = point => {
    const kept = items.filter(item => !touches(point)(item));
    if (kept.length !== items.length) set(kept);
  };

  const drop = () => { pointer.current = null; line.current = null; setLive(null); };
  const down = e => {
    if (e.pointerType === 'pen' && !pencil.current) { pencil.current = true; drop(); }
    if (locked || e.button || tool === 'text' || pointer.current !== null || (pencil.current && e.pointerType === 'touch')) return;
    const point = at(box.current, e);
    if (!point) return;
    pointer.current = e.pointerId;
    box.current.setPointerCapture(e.pointerId);
    line.current = [point.x, point.y];
    if (tool === 'eraser') erase(point); else setLive(line.current);
  };
  const move = e => {
    if (e.pointerId !== pointer.current) return;
    // A Pencil reports more often than the page gets called
    const all = e.nativeEvent.getCoalescedEvents?.() || [];
    for (const part of all.length ? all : [e]) {
      const point = at(box.current, part);
      if (!point) continue;
      if (tool === 'eraser') { erase(point); continue; }
      const [x, y] = line.current.slice(-2);
      if (Math.hypot(point.x - x, point.y - y) >= 4) line.current = [...line.current, point.x, point.y];
    }
    if (tool === 'pen') setLive(line.current);
  };
  const up = e => {
    if (e.pointerId !== pointer.current) return;
    if (tool === 'pen') set([...items, { c: color, p: line.current }]);
    drop();
  };
  const click = e => {
    if (!locked && tool === 'text' && !typing) setTyping(at(box.current, e));
  };
  const type = text => {
    if (text.trim()) set([...items, { c: color, t: text.trim(), x: typing.x, y: typing.y }]);
    setTyping(null);
  };

  return (
    <div>
      <SlideBox fits="19rem" picture={picture} alt={alt} boxRef={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClick={click}
        className={`rounded-xl ring-1 ring-slate-300 ${STILL} ${locked ? '' : 'touch-none'} ${locked ? '' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair'}`}>
        {height => (
          <>
            <Drawing items={ink} height={height} />
            <Drawing items={live ? [...items, { c: color, p: live }] : items} height={height} />
            {typing && (
              <input autoFocus maxLength={120} aria-label="Text on the slide" className="absolute -translate-y-1/2 bg-white border-2 border-primary-600 rounded px-2 py-1 text-base font-bold w-56 max-w-[60%]"
                style={{ ...spot(typing, height), ...(typing.x > 600 && { left: 'auto', right: '2%' }), color: INK[color][1] }}
                onClick={e => e.stopPropagation()} onBlur={e => type(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setTyping(null); }} />
            )}
          </>
        )}
      </SlideBox>
      {!locked && (
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 mt-3">
          <div className="flex items-center gap-1">
            {[['pen', 'Pen', mdiPencil], ['text', 'Text', mdiFormatText], ['eraser', 'Eraser', mdiEraser]].map(([key, label, icon]) => (
              <button key={key} type="button" title={label} aria-label={label} aria-pressed={tool === key} onClick={() => setTool(key)}
                className={`${TOOL} ${tool === key ? 'bg-primary-100 text-primary-800' : 'text-slate-600 hover:bg-slate-100'}`}><Icon path={icon} size={0.95} /></button>
            ))}
            <button type="button" title="Undo" aria-label="Undo" disabled={!undo.current.length} className={`${TOOL} text-slate-600 hover:bg-slate-100`}
              onClick={() => { const last = undo.current.pop(); onChange(last.length ? { items: last } : null); }}><Icon path={mdiUndo} size={0.95} /></button>
            <button type="button" title="Clear everything" aria-label="Clear everything" disabled={!items.length} className={`${TOOL} text-slate-600 hover:bg-slate-100`}
              onClick={() => set([])}><Icon path={mdiTrashCanOutline} size={0.95} /></button>
          </div>
          <div className="flex items-center">
            {INK.map(([name, hex], i) => (
              <button key={name} type="button" title={name} aria-label={name} aria-pressed={color === i} onClick={() => setColor(i)} className="w-11 h-11 inline-flex items-center justify-center">
                <span className={`w-7 h-7 rounded-full ${color === i ? 'ring-2 ring-offset-2 ring-slate-900' : ''}`} style={{ background: hex }} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Drag a marker onto the slide, or tap it and then the spot. Arrow keys move one that has the focus.
export function DragAnswer({ picture, alt, settings, value, onChange, locked, ink = [] }) {
  const box = useRef(null);
  const [held, setHeld] = useState(null);
  const [picked, setPicked] = useState(0);
  const markers = settings?.markers?.length ? settings.markers : [''];
  const places = value?.places || [];
  const waiting = markers.map((_, i) => i).filter(i => !places.some(p => p.i === i));

  const put = (i, point) => {
    const rest = places.filter(p => p.i !== i);
    const next = point ? [...rest, { i, ...point }] : rest;
    onChange(next.length ? { places: next } : null);
    if (point) setPicked(waiting.find(w => w !== i) ?? i);
  };

  const grab = (i, e) => {
    if (locked || e.button) return;
    e.preventDefault();
    e.currentTarget.focus();
    const from = [e.clientX, e.clientY];
    let moved = false;
    const move = m => {
      moved ||= Math.hypot(m.clientX - from[0], m.clientY - from[1]) > 5;
      if (moved) setHeld({ i, x: m.clientX, y: m.clientY });
    };
    const stop = u => {
      for (const [name, f] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) window.removeEventListener(name, f);
      setHeld(null);
      if (!moved) setPicked(i);
      else if (u.type === 'pointerup') put(i, at(box.current, u));
    };
    for (const [name, f] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) window.addEventListener(name, f);
  };

  const keys = (i, place, height) => e => {
    const step = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] }[e.key];
    if (locked || !step) return;
    e.preventDefault();
    const inside = (n, max) => Math.round(Math.min(max, Math.max(0, n)));
    onChange({ places: places.map(p => p.i === i ? { i, x: inside(place.x + step[0], 1000), y: inside(place.y + step[1], height) } : p) });
  };

  return (
    <div>
      <SlideBox fits="19rem" picture={picture} alt={alt} boxRef={box} className={`rounded-xl ring-1 ring-slate-300 ${STILL} ${locked ? '' : 'cursor-pointer'}`}
        onClick={e => { const point = at(box.current, e); if (!locked && point) put(picked, point); }}>
        {height => <><Drawing items={ink} height={height} />{places.map(p => (
          <button key={p.i} type="button" aria-label={`${markers[p.i] || 'Marker'}, on the slide`} disabled={locked}
            onPointerDown={e => grab(p.i, e)} onClick={e => e.stopPropagation()} onKeyDown={keys(p.i, p, height)}
            className={`absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-full touch-none ${held?.i === p.i ? 'opacity-30' : ''}`} style={spot(p, height)}>
            <Dot index={p.i} /><MarkerLabel left={p.x > 700}>{markers[p.i]}</MarkerLabel>
          </button>
        ))}</>}
      </SlideBox>
      {!locked && waiting.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2 mt-3">
          {waiting.map(i => (
            <button key={i} type="button" onPointerDown={e => grab(i, e)} aria-pressed={picked === i}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); put(i, { x: 500, y: 280 }); } }}
              className={`inline-flex items-center gap-2 min-h-11 px-4 rounded-lg border-2 bg-white text-base font-semibold text-slate-800 touch-none cursor-grab select-none [-webkit-touch-callout:none] ${picked === i ? 'border-primary-600' : 'border-slate-200'}`}>
              <Dot index={i} />{markers[i] || 'Drag Me onto the Slide'}
            </button>
          ))}
        </div>
      )}
      {held && <div className="fixed z-50 -translate-x-1/2 -translate-y-1/2 pointer-events-none" style={{ left: held.x, top: held.y }}><Dot index={held.i} /><MarkerLabel>{markers[held.i]}</MarkerLabel></div>}
    </div>
  );
}
