// Lost Macs: mark a Mac lost, and see where it is. The Macs themselves report
// through routes/macApp.js.
const { Router } = require('express');
const { query, withTransaction } = require('../db');
const { authenticate }      = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const macLocation = require('../services/macLocation');

const router = Router();
const auth   = [authenticate, requirePermission('mac_location')];

const MACS = `
  SELECT m.serial_number, m.computer_name, m.console_user, m.app_version, m.location_status, m.last_ip, m.last_seen_at,
    m.last_seen_at > NOW() - INTERVAL '3 minutes' AS online, i.assigned_user,
    r.id AS report_id, r.note, r.lost_at, r.lost_by,
    (SELECT MAX(measured_at) FROM mac_locations l WHERE l.serial_number = m.serial_number) AS located_at
  FROM mac_app_devices m
  LEFT JOIN mac_lost_reports r ON r.serial_number = m.serial_number AND r.found_at IS NULL
  LEFT JOIN LATERAL (
    SELECT assigned_user FROM integration_devices
    WHERE UPPER(serial_number) = m.serial_number AND assigned_user IS NOT NULL
    ORDER BY (source = 'mosyle') DESC LIMIT 1
  ) i ON true`;

// The list says when each Mac was last located, not where. Opening one Mac
// shows the place, and that is recorded.
router.get('/', ...auth, async (req, res) => {
  const { rows: [config] } = await query('SELECT location_mode AS mode FROM mac_app_config');
  const { rows: macs } = await query(`${MACS} WHERE m.system = 'mac' ORDER BY r.lost_at DESC NULLS LAST, m.computer_name, m.serial_number`);
  res.json({ mode: config.mode, macs });
});

router.get('/:serial', ...auth, async (req, res) => {
  const { rows: [mac] } = await query(`${MACS} WHERE m.serial_number = $1`, [req.params.serial]);
  if (!mac) return res.status(404).json({ error: 'Mac not found' });

  const { rows: places } = await query(
    `SELECT id, latitude, longitude, accuracy_m, ip, measured_at FROM mac_locations
     WHERE serial_number = $1 ORDER BY measured_at DESC LIMIT 200`,
    [mac.serial_number]
  );
  // Once per person every 10 minutes, because an open page keeps refreshing.
  if (places.length) {
    await query(
      `INSERT INTO audit_log (actor_id, action, target_type, details)
       SELECT $1::uuid, 'mac_location_view', 'mac', $2::jsonb
       WHERE NOT EXISTS (
         SELECT 1 FROM audit_log WHERE action = 'mac_location_view' AND actor_id IS NOT DISTINCT FROM $1
           AND details = $2::jsonb AND created_at > NOW() - INTERVAL '10 minutes')`,
      [req.user.userId, JSON.stringify({ serial_number: mac.serial_number })]
    );
  }
  const { rows: views } = await query(
    `SELECT a.created_at, COALESCE(u.full_name, u.email, 'ClassGuard') AS name
     FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.action = 'mac_location_view' AND a.details->>'serial_number' = $1
     ORDER BY a.created_at DESC LIMIT 10`,
    [mac.serial_number]
  );
  res.json({ ...mac, places, views, keep_days: macLocation.KEEP_TRAIL_DAYS });
});

router.post('/:serial/lost', ...auth, async (req, res) => {
  const { serial } = req.params;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) || null : null;
  const marked = await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO mac_lost_reports (serial_number, note, lost_by)
       SELECT serial_number, $2::text, $3::text FROM mac_app_devices WHERE serial_number = $1 AND system = 'mac'
       ON CONFLICT (serial_number) WHERE found_at IS NULL DO NOTHING`,
      [serial, note, req.user.email]
    );
    if (rowCount) await macLocation.audit(client, req.user, 'mac_marked_lost', { serial_number: serial });
    return rowCount;
  });
  if (!marked) return res.status(409).json({ error: 'This Mac is already marked lost, or is no longer in the list' });
  res.status(201).json({ ok: true });
});

router.post('/:serial/found', ...auth, async (req, res) => {
  const { serial } = req.params;
  const closed = await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE mac_lost_reports SET found_at = NOW(), found_by = $2 WHERE serial_number = $1 AND found_at IS NULL`,
      [serial, req.user.email]
    );
    if (rowCount) await macLocation.audit(client, req.user, 'mac_marked_found', { serial_number: serial });
    return rowCount;
  });
  if (!closed) return res.status(409).json({ error: "This Mac isn't marked lost" });
  res.json({ ok: true });
});

router.delete('/:serial/places', ...auth, async (req, res) => {
  const { serial } = req.params;
  await withTransaction(async (client) => {
    await client.query('DELETE FROM mac_locations WHERE serial_number = $1', [serial]);
    await macLocation.audit(client, req.user, 'mac_location_delete', { serial_number: serial });
  });
  res.status(204).end();
});

module.exports = router;
