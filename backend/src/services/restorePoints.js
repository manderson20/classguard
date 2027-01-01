// The Backup & Restore page's side of restore points. The host does the work
// (infrastructure/restore-points/restore-points.sh, which also explains how a
// restore works); this lists its files and queues tasks for it. Primary only.
const fs   = require('fs');
const path = require('path');
const { pool } = require('../db');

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

module.exports = { list, isId, find, currentTask, isRestoring, queue, Refused };
