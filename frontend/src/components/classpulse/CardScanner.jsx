import { useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCameraFlipOutline } from '@mdi/js';

const EVERY_MS = 150;
const WIDE = 640; // enough for a card held at arm's length, and fast on an old iPad
// What a student's card says: this page's address with the code behind the #.
const codeIn = text => /\/my-lesson#([A-Z0-9]{16})$/.exec(text)?.[1];

// The camera picture, and onCode(code) for a student card in front of it. Other
// codes are left alone. Safari has no reader of its own, so a small library does it.
export default function CardScanner({ onCode, paused }) {
  const video = useRef(null);
  const [facing, setFacing] = useState('user');
  const [problem, setProblem] = useState(null);
  const [tries, setTries] = useState(0);
  const latest = useRef({});
  useEffect(() => { latest.current = { onCode, paused }; });

  useEffect(() => {
    let stream, timer, over = false;
    const canvas = document.createElement('canvas');
    const stop = () => { clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); stream = null; };
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setProblem('This page needs a secure address (https) to use the camera.');
      try {
        const [{ default: read }, camera] = await Promise.all([
          import('jsqr'), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 } } })]);
        stream = camera;
        if (over || document.hidden) return stop();
        setProblem(null);
        const v = video.current;
        v.srcObject = camera;
        await v.play().catch(() => {});
        const look = () => {
          if (over || !stream) return;
          if (v.videoWidth && !latest.current.paused) {
            canvas.width = Math.min(WIDE, v.videoWidth);
            canvas.height = Math.round(canvas.width * v.videoHeight / v.videoWidth);
            const pen = canvas.getContext('2d', { willReadFrequently: true });
            pen.drawImage(v, 0, 0, canvas.width, canvas.height);
            const picture = pen.getImageData(0, 0, canvas.width, canvas.height);
            const code = codeIn(read(picture.data, picture.width, picture.height, { inversionAttempts: 'dontInvert' })?.data || '');
            if (code) latest.current.onCode(code);
          }
          timer = setTimeout(look, EVERY_MS);
        };
        look();
      } catch (e) {
        if (!over) setProblem(e.name === 'NotAllowedError' ? 'The camera is off for this page. Tap Try Again, then Allow.' : 'The camera didn’t start.');
      }
    };
    // iPadOS stops the camera of a page that isn't shown
    const shown = () => { if (document.hidden) stop(); else if (!stream) start(); };
    start();
    document.addEventListener('visibilitychange', shown);
    return () => { over = true; stop(); document.removeEventListener('visibilitychange', shown); };
  }, [facing, tries]);

  return (
    <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-900">
      <video ref={video} playsInline muted className={`w-full h-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
      {problem ? (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-white">
          <p>{problem}</p>
          <button type="button" className="btn-secondary min-h-11" onClick={() => setTries(n => n + 1)}>Try Again</button>
        </div>
      ) : (
        <>
          <span className="absolute inset-[14%] rounded-3xl border-4 border-white/80 pointer-events-none" />
          <button type="button" aria-label="Use the other camera" title="Use the other camera" onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))}
            className="absolute right-3 bottom-3 w-12 h-12 rounded-full bg-black/50 text-white flex items-center justify-center">
            <Icon path={mdiCameraFlipOutline} size={1} />
          </button>
        </>
      )}
    </div>
  );
}
