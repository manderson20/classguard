// Values people type in ClassGuard that end up in files a root process on the
// server reads (FreeRADIUS, Keepalived, chrony, the Zabbix agent). In those files a
// line break starts a new setting, and a setting can run a program, so nothing
// typed in a form may add one. Anything saved before these checks existed goes
// through the same functions when the file is written.

const text = (value) => (value == null ? '' : String(value));

// One line: control characters, line breaks included, become spaces.
// eslint-disable-next-line no-control-regex
const oneLine = (value) => text(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

// One word. These files end a value at the first space anyway.
const word = (value, fallback = '') => oneLine(value).split(/\s/)[0] || fallback;

// --- FreeRADIUS's clients.conf ---

// A client's name can't hold spaces or quotes: FreeRADIUS then refuses the
// whole file, and nobody can join Wi-Fi.
const radiusName = (value, fallback = 'client') =>
  oneLine(value).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || fallback;

// Secrets made of these characters are written as they always were. Others are
// quoted, with single quotes so that ${...} means nothing in them.
const radiusValue = (value) => {
  const v = text(value);
  return /^[A-Za-z0-9._@%+=:,~^*!?-]+$/.test(v) ? v : `'${v.replace(/[\\']/g, '\\$&')}'`;
};

// eslint-disable-next-line no-control-regex
const hasControl = (value) => /[\u0000-\u001f\u007f]/.test(text(value));

// --- Server addresses ---

// A name or address, or several with commas between them.
const isServerList = (value) => /^[A-Za-z0-9_.:/-]+( *, *[A-Za-z0-9_.:/-]+)*$/.test(text(value).trim());

module.exports = { oneLine, word, radiusName, radiusValue, hasControl, isServerList };
