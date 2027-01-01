// Whether the DNS filter still gets policies and settings from the backend.
// Without them it goes on with what it has, and nobody would notice. Shown on
// the Dashboard and in Zabbix.
const axios  = require('axios');
const config = require('./config');

const GRACE_MS = 60_000; // a restart or an update is shorter
let failingSince = null;

const ours = cfg => (cfg?.url || '').startsWith(config.backend.url);
// "Not found" for one student is an answer. No answer, a refusal or a server error isn't.
const refused = status => !status || status >= 500 || [401, 403, 429].includes(status);

function note(ok, now = Date.now()) { failingSince = ok ? null : failingSince || now; }

axios.interceptors.response.use(
  (res) => { if (ours(res.config)) note(true); return res; },
  (err) => { if (ours(err.config)) note(!refused(err.response?.status)); return Promise.reject(err); });

function state(now = Date.now()) {
  return failingSince && now - failingSince > GRACE_MS
    ? { ok: false, since: new Date(failingSince).toISOString() } : { ok: true };
}

module.exports = { note, state };
