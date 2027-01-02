// A sound on a slide: an uploaded file, named after what is in it, beside the slide
// pictures and videos in the screenshots volume (see lessonFiles.js).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { SCREENSHOT_DIR } = require('./screenshotFiles');

const SOUND_DIR = path.join(SCREENSHOT_DIR, 'classpulse-audio');
const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' };

// What every browser can play, also on an iPad
function kindOf(buffer) {
  const text = (from, to) => buffer.toString('latin1', from, to);
  if (text(0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe6) === 0xe2)) return 'mp3';
  if (text(4, 8) === 'ftyp') return 'm4a';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  return null;
}

// Gives an uploaded file its own name. { file, title }, or null for something else than a sound
async function keep(upload, original) {
  const buffer = await fs.promises.readFile(upload);
  const kind = kindOf(buffer);
  if (!kind) return null;
  const file = `${crypto.createHash('sha256').update(buffer).digest('hex')}.${kind}`;
  await fs.promises.rename(upload, path.join(SOUND_DIR, file));
  return { file, title: String(original || 'Sound').replace(/\.\w{2,5}$/, '').slice(0, 200) };
}

// { path, type } of a slide's sound, or null
function find(audio) {
  const kind = /^[\da-f]{64}\.(mp3|m4a|wav)$/.exec(audio?.file || '')?.[1];
  return kind ? { path: path.join(SOUND_DIR, audio.file), type: TYPES[kind] } : null;
}

// As pages see it. The start of the name makes a new address for a new sound.
const forPage = audio => (audio ? { title: audio.title, version: audio.file.slice(0, 12) } : null);

module.exports = { SOUND_DIR, MAX_BYTES, keep, find, forPage };
