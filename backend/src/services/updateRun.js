// Reads and writes update_schedule for the System Updates page. Writes only
// work on the primary (a standby's database is read-only, see routes/ha.js for
// the relay); reads work on any node, including while another one restarts.
const { pool } = require('../db');

const CANCELLED = 'Cancelled by admin';
// A server that hasn't reported for this long doesn't hold up the others.
const OFFLINE_SECONDS = 300;
const PAGE_SIZE = 10;

// Servers update one at a time, so the others keep answering DNS and Wi-Fi
// sign-ins. The primary goes first: only it can change the database, and the
// new code on a standby needs the new tables. In the order they get their turn:
async function activeUpdates() {
  const { rows } = await pool.query(
    `SELECT s.*, n.hostname, s.scheduled_at <= NOW() AS due,
            n.ha_role IS DISTINCT FROM 'primary' AND COALESCE(n.last_seen < NOW() - make_interval(secs => $1), true) AS offline
     FROM update_schedule s JOIN nodes n ON n.node_id = s.node_id
     WHERE s.status IN ('pending','in_progress')
     ORDER BY n.ha_role IS NOT DISTINCT FROM 'primary' DESC, n.hostname, n.node_id`,
    [OFFLINE_SECONDS]
  );
  return rows;
}

// The server that has to finish before this one may start, if any.
function blockedBy(row, rows) {
  if (row.status !== 'pending') return undefined;
  return rows.find(r => r !== row && r.status === 'in_progress')
    || rows.find((r, i) => r !== row && r.due && !r.offline && (row.offline || i < rows.indexOf(row)));
}

// What this node's update-watcher has to do now, or null. Only asked on the
// primary, so that one server decides. A server can keep asking while it waits.
async function taskFor(nodeId) {
  const rows = await activeUpdates();
  const mine = rows.find(r => r.node_id === nodeId);
  if (!mine || mine.status === 'in_progress') return mine || null; // picks up a crashed update
  return mine.due && !blockedBy(mine, rows) ? mine : null;
}

// Whether the primary is away because it's being updated, as far as this
// standby's copy of the database knows. Not forever: an update can break it.
async function primaryIsUpdating() {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM update_schedule s JOIN nodes n ON n.node_id = s.node_id
     WHERE n.ha_role = 'primary' AND s.status = 'in_progress'
       AND GREATEST(s.started_at, s.progress_at) > NOW() - INTERVAL '20 minutes'`
  );
  return rowCount > 0;
}

// Reported by the node's host-level update-watcher.
async function recordStatus(nodeId, status, log) {
  const finished = status === 'completed' || status === 'failed';
  // started_at keeps its first value: a crashed run that the watcher picks up
  // again is still the same update.
  const { rowCount } = await pool.query(
    `UPDATE update_schedule SET status = $1, log = $2,
       started_at   = COALESCE(started_at, NOW()),
       completed_at = CASE WHEN $4 THEN NOW() ELSE completed_at END
     WHERE node_id = $3 AND status IN ('pending','in_progress')`,
    [status, log || null, nodeId, finished]
  );
  // Whatever went wrong would likely go wrong on the next server too.
  if (status === 'failed' && rowCount) {
    await pool.query(
      `UPDATE update_schedule SET status = 'failed', completed_at = NOW(),
         log = '[ERROR] Not started, because the update failed on ' || COALESCE((SELECT hostname FROM nodes WHERE node_id = $1), $1) || '.'
       WHERE status = 'pending' AND scheduled_at <= NOW()`,
      [nodeId]
    );
  }
}

// For a primary that stopped during its update and was replaced.
const abandon = (nodeId) =>
  recordStatus(nodeId, 'failed', '[ERROR] This server stopped responding, and another one took over as primary.');

// Why an update failed: the last [ERROR] line install.sh printed, without its
// terminal colors.
const ERROR_LINE = String.raw`substring(s.log from '.*\[ERROR\]\S*\s+([^\n]+)')`;

// The watcher repeats this every few seconds, so a report lost while the API
// restarts doesn't matter, and progress_at shows the update is still alive.
async function recordStep(nodeId, step) {
  await pool.query(
    `UPDATE update_schedule SET step = $1, progress_at = NOW()
     WHERE node_id = $2 AND status = 'in_progress'`,
    [step, nodeId]
  );
}

const isStep = (step) => typeof step === 'string' && /^[a-z_]{1,30}$/.test(step);

// The latest update of every node that is scheduled, running or finished in
// the last 15 minutes. Ages are worked out here because a browser's clock can
// be off.
async function currentRun() {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (s.node_id)
            s.node_id, n.hostname, s.target_version, s.scheduled_at, s.status, s.step,
            s.status = 'in_progress' OR (s.status = 'pending' AND s.scheduled_at <= NOW()) AS running,
            s.log IS NOT DISTINCT FROM $1 AS cancelled,
            CASE WHEN s.status = 'failed' THEN ${ERROR_LINE} END AS error,
            EXTRACT(EPOCH FROM COALESCE(s.completed_at, NOW()) - COALESCE(s.started_at, s.scheduled_at))::int AS elapsed_seconds,
            EXTRACT(EPOCH FROM NOW() - s.progress_at)::int AS last_report_seconds
     FROM update_schedule s
     JOIN nodes n ON n.node_id = s.node_id
     WHERE s.status IN ('pending','in_progress') OR s.completed_at > NOW() - INTERVAL '15 minutes'
     ORDER BY s.node_id, s.created_at DESC`,
    [CANCELLED]
  );
  const active = await activeUpdates();
  for (const row of rows.filter(r => r.running && r.status === 'pending')) {
    const mine = active.find(r => r.node_id === row.node_id);
    row.waiting_for = (mine && blockedBy(mine, active)?.hostname) || null;
  }
  return rows.sort((a, b) => a.hostname.localeCompare(b.hostname));
}

async function history(page) {
  const current = Math.max(1, Number.parseInt(page, 10) || 1);
  const { rows: [{ total }] } = await pool.query(
    `SELECT COUNT(*)::int AS total FROM update_schedule s JOIN nodes n ON n.node_id = s.node_id
     WHERE s.status IN ('completed','failed')`
  );
  const { rows } = await pool.query(
    `SELECT s.id, n.hostname, s.target_version, s.scheduled_at, s.completed_at, s.status,
            s.log IS NOT DISTINCT FROM $1 AS cancelled,
            s.log LIKE 'Restored from %' AS restored,
            CASE WHEN s.status = 'failed' THEN ${ERROR_LINE} END AS error
     FROM update_schedule s JOIN nodes n ON n.node_id = s.node_id
     WHERE s.status IN ('completed','failed')
     ORDER BY date_trunc('second', s.created_at) DESC, n.hostname, s.id
     LIMIT $2 OFFSET $3`,
    [CANCELLED, PAGE_SIZE, (current - 1) * PAGE_SIZE]
  );
  return { rows, total, page: current, page_size: PAGE_SIZE };
}

module.exports = { CANCELLED, taskFor, primaryIsUpdating, recordStatus, abandon, recordStep, isStep, currentRun, history };
