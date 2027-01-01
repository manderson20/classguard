// Turning this server into a standby of another one, after its admin clicked
// "Join Cluster".
//
// The container can't replace its own database or change .env, so a script on the
// server does it: infrastructure/cluster-join/join-cluster.sh asks for the plan
// every minute and reports how far it is. The plan holds the cluster's secrets.
// It's only kept in memory, and only the script gets it.
const STEPS = ['waiting', 'connecting', 'copying', 'switching'];

// { plan, step, startedAt } while it's on, or { error } after it failed.
let join = null;

const VALUE = {
  jwtSecret:    /^[\w.+/=-]{16,500}$/,
  extensionKey: /^[A-Za-z0-9+/=]{1000,6000}$/,
  nodeId:       /^[\w.-]{1,100}$/,
  host:         /^[A-Za-z0-9.-]{1,253}$/,
  password:     /^[A-Za-z0-9]{8,100}$/,
  slot:         /^[a-z0-9_]{1,63}$/,
  dbPassword:   /^[A-Za-z0-9_.~-]{8,200}$/,
};

// Everything ends up in .env or a command that root runs, so nothing odd gets through.
function makePlan({ jwtSecret, extensionSigningKey, replication }, nodeId) {
  const plan = {
    jwtSecret, nodeId, extensionKey: extensionSigningKey || '',
    host: replication?.host, password: replication?.password, slot: replication?.slot, dbPassword: replication?.appDbPassword,
  };
  for (const [name, allowed] of Object.entries(VALUE)) {
    if (name === 'extensionKey' && !plan[name]) continue; // it follows by itself, see extensionKey.js
    if (!allowed.test(plan[name] || '')) throw new Error(`The other server sent a value this server can't use (${name})`);
  }
  return plan;
}

function begin(secrets, nodeId) {
  join = { plan: makePlan(secrets, nodeId), step: 'waiting', startedAt: Date.now() };
}

const inProgress = () => !!join?.plan;
// For the script. It has the plan from here on, so asking again after a crash still works.
const plan = () => join?.plan || null;

function report({ step, error }) {
  if (error) join = { error: String(error).slice(0, 500) };
  else if (join?.plan && STEPS.includes(step)) join.step = step;
}

const status = () => (!join ? { state: 'none' }
  : join.error ? { state: 'failed', error: join.error }
    : { state: 'joining', step: join.step, started_at: new Date(join.startedAt).toISOString() });

module.exports = { begin, plan, inProgress, report, status, makePlan };
