// Hidden page that scores pictures for pornography, using the NSFWJS
// "MobileNetV2Mid" model (MIT licence) with TensorFlow.js. Everything stays in
// memory on this device. Opened by src/lib/imageCheck.js.
import * as tf from '@tensorflow/tfjs-core';
import { loadGraphModel } from '@tensorflow/tfjs-converter';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';

const INPUT = 224;
const MAX_BYTES = 15 * 1024 * 1024;
const REMEMBER = 1000;
const RETRY_AFTER = 5 * 60 * 1000;
const CLOSE_AFTER = 5 * 60 * 1000; // with nothing to check, to give the memory back
// The model's answers, in order
const [, HENTAI, , PORN] = ['drawing', 'hentai', 'neutral', 'porn', 'sexy'].keys();

let model = null;
function loadModel() {
  if (model) return model;
  model = (async () => {
    // Its threads need workers made from text, which extensions don't allow
    tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false);
    setWasmPaths(chrome.runtime.getURL('image-model/'));
    await tf.setBackend('wasm');
    await tf.ready();
    return loadGraphModel(chrome.runtime.getURL('image-model/model.json'));
  })();
  // Each attempt takes tens of MB, so don't try again for every picture
  model.catch(() => setTimeout(() => { model = null; }, RETRY_AFTER));
  return model;
}

async function download(url) {
  // No cookies: this repeats a request the page made, so it must not act as
  // the student a second time.
  const res = await fetch(url, { credentials: 'omit', cache: 'force-cache', signal: AbortSignal.timeout(10_000) });
  const blob = await res.blob();
  if (!res.ok || !blob.type.startsWith('image/') || blob.size > MAX_BYTES) throw new Error('No picture');
  return blob;
}

const scores = new Map(); // address -> score
async function score({ url, data }) {
  const key = !data && /^https?:/.test(url || '') ? url : null;
  if (!data && !key && !/^data:image\//.test(url || '')) return null;
  if (key && scores.has(key)) return scores.get(key);

  const net    = await loadModel();
  const blob   = data ? await (await fetch(data)).blob() : await download(url);
  const bitmap = await createImageBitmap(blob, { resizeWidth: INPUT, resizeHeight: INPUT, resizeQuality: 'high' });
  const ctx = new OffscreenCanvas(INPUT, INPUT).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; // behind see-through pictures
  ctx.fillRect(0, 0, INPUT, INPUT);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const { data: rgba } = ctx.getImageData(0, 0, INPUT, INPUT);
  const input = new Float32Array(INPUT * INPUT * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    input[j++] = rgba[i] / 255;
    input[j++] = rgba[i + 1] / 255;
    input[j++] = rgba[i + 2] / 255;
  }
  const answer = tf.tidy(() => net.predict(tf.tensor4d(input, [1, INPUT, INPUT, 3])));
  const p = await answer.data();
  answer.dispose();
  const result = p[PORN] + p[HENTAI];
  if (key) {
    scores.set(key, result);
    if (scores.size > REMEMBER) scores.delete(scores.keys().next().value);
  }
  return result;
}

let idle;
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.target !== 'image-checker' || sender.id !== chrome.runtime.id || sender.tab) return;
  clearTimeout(idle);
  idle = setTimeout(() => window.close(), CLOSE_AFTER);
  score(msg).then(s => respond({ score: s }), err => respond({ error: err.message }));
  return true;
});
