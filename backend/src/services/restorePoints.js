// The Backup & Restore page's side of restore points. The host does the work
// (infrastructure/restore-points/restore-points.sh, which also explains how a
// restore works); this lists its files and queues tasks for it. On a standby the
// files are its copies of the primary's.
const fs   = require('fs');
const path = require('path');
const { pool } = require('../db');
const config = require('../config');

const ID_RE = /^\d{8}T\d{6}Z$/;

const directory = () => process.env.RESTORE_POINT_DIR || '/app/restore-points';

function list() {
  let names;
  try {
    names = fs.readdirSync(directory());
  } catch {
    return []; // none made yet
  }
  return names
    .filter(n => n.endsWith('.json') && ID_RE.test(n.slice(0, -5)))
    .flatMap(n => {
      try {
        const { id, created_at, reason, note, version, commit, to_version, size } =
          JSON.parse(fs.readFileSync(path.join(directory(), n), 'utf8'));
        return [{ id, created_at, reason, note, version, to_version, size, restorable: !!commit }];
      } catch {
        return []; // deleted a moment ago
      }
    })
    .sort((a, b) => b.id.localeCompare(a.id));
}

const isId = (id) => ID_RE.test(id);
const find = (id) => list().find(p => p.id === id);

// What the other servers have copied, as their own hosts reported. A server that
// never reported has state null. Includes servers that don't copy because they
// aren't a standby, so that a wrong role shows instead of the server missing.
async function copies() {
  const { rows } = await pool.query(
    `SELECT n.node_id, COALESCE(n.hostname, n.node_id) AS name, c.state, c.point_id, c.copied_bytes::float AS copied_bytes,
            c.error, c.updated_at, n.ha_role AS role, n.last_seen,
            COALESCE(n.last_seen < NOW() - INTERVAL '5 minutes', TRUE) AS offline, COALESCE(c.points, '[]') AS points,
            COALESCE(c.updated_at < NOW() - INTERVAL '10 minutes', FALSE) AS stale,
            CASE WHEN s.node_id IS NOT NULL THEN json_build_object('total', s.total, 'missing', s.missing, 'gone', s.gone, 'problem', s.problem) END AS screenshots, s.lesson_files
     FROM nodes n LEFT JOIN restore_point_copies c ON c.node_id = n.node_id
                  LEFT JOIN screenshot_copies s ON s.node_id = n.node_id
     WHERE n.node_id <> $1 AND n.is_active ORDER BY name`,
    [config.node.id]
  );
  return rows;
}

// On a standby: why its host can't report to the primary's database, or null.
// The heartbeat passes it on, and noteCopyProblem stores it on the primary.
const COPY_STOPPED_MS = 10 * 60_000;
function copyProblem(uptimeMs = process.uptime() * 1000) {
  let status;
  try {
    status = JSON.parse(fs.readFileSync(path.join(directory(), 'copy-status'), 'utf8'));
  } catch {
    status = null; // never ran
  }
  if (status && Date.now() - new Date(status.at) < COPY_STOPPED_MS) return status.problem || null;
  if (uptimeMs < COPY_STOPPED_MS) return null; // just started, give it time
  return 'The job that copies them isn\'t running on that server. Check there: systemctl status classguard-update-watcher.timer';
}

async function noteCopyProblem(nodeId, problem) {
  await pool.query(
    `INSERT INTO restore_point_copies (node_id, state, error) VALUES ($1, 'failed', $2)
     ON CONFLICT (node_id) DO UPDATE SET state = 'failed', error = EXCLUDED.error, point_id = NULL, updated_at = NOW()`,
    [nodeId, String(problem).slice(0, 600)]
  );
}

// Standbys still without the newest restore point after a time that is ample
// for copying it, or null when there is nothing to copy or nowhere to.
const COPY_HOURS = 2;
async function serversBehind() {
  const [newest] = list();
  const servers = (await copies()).filter(s => s.role === 'standby');
  if (!newest || !servers.length) return null;
  if (Date.now() - new Date(newest.created_at) < COPY_HOURS * 3_600_000) return 0;
  return servers.filter(s => !s.points.some(p => p.id === newest.id)).length;
}

// The running task, or the last one for a while after it ended.
async function currentTask() {
  const { rows: [task] } = await pool.query(
    `SELECT id, kind, point_id, version, status, step, error, completed_at,
            EXTRACT(EPOCH FROM COALESCE(completed_at, NOW()) - created_at)::int AS elapsed_seconds
     FROM restore_point_tasks
     WHERE status IN ('pending', 'in_progress') OR completed_at > NOW() - INTERVAL '1 hour'
     ORDER BY completed_at DESC NULLS FIRST LIMIT 1`
  );
  return task || null;
}

async function isRestoring() {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM restore_point_tasks WHERE kind = 'restore' AND status IN ('pending', 'in_progress')`
  );
  return rowCount > 0;
}

class Refused extends Error {}

async function queue(kind, { point, note, requestedBy }) {
  if (kind === 'restore') {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM update_schedule WHERE status = 'in_progress' OR (status = 'pending' AND scheduled_at <= NOW())`
    );
    if (rowCount) throw new Refused('An update is running. Wait until it has finished on every server.');
  }
  try {
    await pool.query(
      `INSERT INTO restore_point_tasks (kind, point_id, version, note, requested_by) VALUES ($1, $2, $3, $4, $5)`,
      [kind, point?.id || null, point?.version || null, note || null, requestedBy || null]
    );
  } catch (err) {
    if (err.code === '23505') throw new Refused('Another backup or restore is still running.', { cause: err });
    throw err;
  }
  await pool.query(
    `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, $2, 'restore_point', $3)`,
    [requestedBy || null, `restore_point_${kind}`, JSON.stringify({ id: point?.id, version: point?.version, note })]
  );
}

module.exports = { list, copies, copyProblem, noteCopyProblem, serversBehind, isId, find, currentTask, isRestoring, queue, Refused };
