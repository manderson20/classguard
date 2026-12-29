// Reads and writes update_schedule for the System Updates page. Writes only
// work on the primary (a standby's database is read-only, see routes/ha.js for
// the relay); reads work on any node, including while another one restarts.
const { pool } = require('../db');

const CANCELLED = 'Cancelled by admin';
const PAGE_SIZE = 10;

// Reported by the node's host-level update-watcher.
async function recordStatus(nodeId, status, log) {
  const finished = status === 'completed' || status === 'failed';
  // started_at keeps its first value: a crashed run that the watcher picks up
  // again is still the same update.
  await pool.query(
    `UPDATE update_schedule SET status = $1, log = $2,
       started_at   = COALESCE(started_at, NOW()),
       completed_at = CASE WHEN $4 THEN NOW() ELSE completed_at END
     WHERE node_id = $3 AND status IN ('pending','in_progress')`,
    [status, log || null, nodeId, finished]
  );
}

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

module.exports = { CANCELLED, recordStatus, recordStep, isStep, currentRun, history };
