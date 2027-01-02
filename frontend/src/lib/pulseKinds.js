import { mdiCursorMove, mdiDraw, mdiEmoticonConfusedOutline, mdiEmoticonHappyOutline, mdiEmoticonNeutralOutline, mdiFormTextbox, mdiFormatListBulleted, mdiNumeric, mdiPoll, mdiScaleBalance, mdiTicketOutline } from '@mdi/js';

// How students can answer a slide. `prompt` is the text a new question starts with.
export const KINDS = [
  { value: 'draw',            label: 'Draw',            icon: mdiDraw,               prompt: 'Draw your answer on the slide.' },
  { value: 'drag',            label: 'Drag',            icon: mdiCursorMove,         prompt: 'Drag the marker to your answer.' },
  { value: 'number',          label: 'Number',          icon: mdiNumeric,            prompt: 'Type a number.' },
  { value: 'short_answer',    label: 'Short Answer',    icon: mdiFormTextbox,        prompt: 'Type your answer.' },
  { value: 'multiple_choice', label: 'Multiple Choice', icon: mdiFormatListBulleted, prompt: 'Choose the right answer.' },
  { value: 'poll',            label: 'Poll',            icon: mdiPoll,               prompt: 'What do you think?' },
  { value: 'true_false',      label: 'True / False',    icon: mdiScaleBalance,       prompt: 'True or false?' },
  { value: 'exit_ticket',     label: 'Exit Ticket',     icon: mdiTicketOutline,      prompt: 'How well do you understand today\'s lesson?' },
];

export const kindOf = value => KINDS.find(k => k.value === value) || KINDS.find(k => k.value === 'short_answer');

export const kindLabel = value => kindOf(value).label;

// The right answer of a question without choices, as the teacher set it
export const rightWords = ({ question_type: kind, settings = {} }) => (kind === 'number' && settings.answer !== undefined
  ? `${settings.answer}${settings.margin ? `, give or take ${settings.margin}` : ''}` : kind === 'short_answer' && settings.accept?.length ? settings.accept.join(' or ') : null);

// Answered on the picture of the slide itself
export const ON_SLIDE = ['draw', 'drag'];

export const INK = [['Red', '#dc2626'], ['Blue', '#1d4ed8'], ['Green', '#16803c'], ['Orange', '#ea7a0c'], ['Black', '#0f172a']];
const MARKERS = ['#dc2626', '#1d4ed8', '#16803c', '#7c3aed', '#b45309', '#be185d', '#0e7490', '#4d7c0f', '#475569', '#0f172a'];
export const markerColor = i => MARKERS[i % MARKERS.length];

// What students can tap at any moment
export const FEELINGS = [
  { value: 'got_it',   label: 'Got It',   icon: mdiEmoticonHappyOutline,    color: 'text-green-700' },
  { value: 'not_sure', label: 'Not Sure', icon: mdiEmoticonNeutralOutline,  color: 'text-amber-700' },
  { value: 'lost',     label: 'Lost',     icon: mdiEmoticonConfusedOutline, color: 'text-red-700' },
];
