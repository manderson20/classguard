import { useEffect, useState } from 'react';

// Reads a text aloud with the voices of the device itself. Voices that send the
// text to another company's server aren't used, so a language that the device
// has no voice for can't be read.
export const LANGUAGES = [
  ['en-US', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'],
  ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['vi', 'Vietnamese'], ['la', 'Latin'],
];

const engine = window.speechSynthesis;
const plain = lang => lang.replace('_', '-').toLowerCase();

function voiceFor(voices, language) {
  const wanted = plain(language);
  const local = voices.filter(v => v.localService);
  return local.find(v => plain(v.lang) === wanted) || local.find(v => plain(v.lang).split('-')[0] === wanted.split('-')[0]) || null;
}

// Gives (text, language) => a function that reads it, or null when this device can't.
export default function useSpeech() {
  const [voices, setVoices] = useState(() => engine?.getVoices() || []);
  useEffect(() => {
    if (!engine) return;
    const load = () => setVoices(engine.getVoices());
    load(); // some browsers have them only a moment later
    engine.addEventListener?.('voiceschanged', load);
    return () => { engine.removeEventListener?.('voiceschanged', load); engine.cancel(); };
  }, []);
  return (text, language) => {
    const voice = text && voiceFor(voices, language);
    return voice ? () => {
      engine.cancel();
      const words = new SpeechSynthesisUtterance(text);
      Object.assign(words, { voice, lang: voice.lang, rate: 0.9 });
      engine.speak(words);
    } : null;
  };
}
