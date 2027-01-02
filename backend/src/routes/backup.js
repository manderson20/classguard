// Encrypted export/import of district configuration for moving to new
// hardware. See services/configBackup.js for exactly what is and isn't
// included and why. Export is delegable (read-only, low blast radius);
// restore is hardcoded superadmin-only, same tier as VPN CA/HA promote/
// TLS issuance -- a bad restore can overwrite the whole district's
// configuration in a single request.
const express = require('express');
const multer  = require('multer');
const { authenticate } = require('../middleware/auth');
const { requirePermission, localOnly } = require('../middleware/permissions');
const { ownScript } = require('../middleware/ownScript');
const { requireSuperadmin }    = require('../middleware/roles');
const configBackup    = require('../services/configBackup');
const restoredKeys    = require('../services/restoredKeys');
const scheduledBackup = require('../services/scheduledBackup');
const sftpBackup = require('../services/sftpBackup');
const restorePoints   = require('../services/restorePoints');
const screenshotBackup = require('../services/screenshotBackup');
const screenshotFiles  = require('../services/screenshotFiles');
const lessonFiles      = require('../services/lessonFiles');
const { query }        = require('../db');
const fs               = require('fs');
const path             = require('path');
const { findPrimary } = require('../services/primaryNode');
const config          = require('../config');

const router = express.Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

router.post('/export', authenticate, requirePermission('backup_export'), async (req, res) => {
  const { passphrase } = req.body;
  if (!passphrase || passphrase.length < 8) {
    return res.status(400).json({ error: 'A passphrase of at least 8 characters is required' });
  }
  try {
    // Env identity (JWT_SECRET / EXTENSION_SIGNING_KEY) rides along only in
    // superadmin exports — see configBackup.js for why a delegated exporter
    // must not receive it.
    const buffer = await configBackup.createBackup(passphrase, {
      includeEnvIdentity: req.user?.role === 'superadmin',
    });
    const filename = `classguard-backup-${new Date().toISOString().slice(0, 10)}.cgbk`;
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    res.send(buffer);
  } catch (err) {
    console.error('[backup] export error:', err.message);
    res.status(500).json({ error: 'Failed to create backup' });
  }
});

// No passphrase needed -- the header (created-at, ClassGuard version,
// table list) is stored in cleartext specifically so an admin can confirm
// "is this the right file" before committing to the destructive restore
// step below.
router.post('/preview', authenticate, requireSuperadmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    res.json({ ...configBackup.previewBackup(req.file.buffer), server: await restoredKeys.own() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/restore', authenticate, requireSuperadmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const { passphrase } = req.body;
  if (!passphrase) return res.status(400).json({ error: 'Passphrase is required' });
  if (restoredKeys.inProgress()) return res.status(409).json({ error: 'The last restore is still being finished. Try again in a few minutes.' });

  try {
    const result = await configBackup.restoreBackup(req.file.buffer, passphrase, { replaceExtensionKey: req.body.replace_extension_key === 'true' });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET and POST /api/v1/backup/restored-keys — for
// infrastructure/restored-keys/apply-restored-keys.sh on this server.
router.get('/restored-keys', localOnly, ownScript, (req, res) => res.set('Cache-Control', 'no-store').json({ keys: restoredKeys.plan() }));
router.post('/restored-keys', localOnly, ownScript, async (req, res) => {
  try {
    await restoredKeys.report(req.body || {});
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// How far the restart after a restore is. The account that restored is usually gone
// by then, so the ticket from its answer stands in for it. It only tells the state.
router.post('/restore-status', (req, res) => {
  const status = restoredKeys.status(req.body?.ticket);
  if (!status) return res.status(404).json({ error: 'No restore with this ticket' });
  res.json(status);
});

// --- Screenshots --------------------------------------------------------------
// These files can be gigabytes, so an upload goes to the backups disk and not
// into memory. Signing in is checked before the upload starts.
const bigUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, done) => fs.mkdir(scheduledBackup.BACKUP_DIR, { recursive: true }, err => done(err, scheduledBackup.BACKUP_DIR)),
    // Named here, and the address is kept for what follows. Nothing of it
    // comes from the upload.
    filename: (req, file, done) => {
      const name = `upload-${process.pid}-${Date.now()}.tmp`;
      req.uploadedTo = path.join(scheduledBackup.BACKUP_DIR, name);
      done(null, name);
    },
  }),
  limits: { fileSize: 50 * 1024 ** 3, files: 1 },
});
let restoringScreenshots = false;
router.post('/screenshots/restore', authenticate, requireSuperadmin, (req, res, next) => {
  if (restoringScreenshots) return res.status(409).json({ error: 'Screenshots are already being restored' });
  restoringScreenshots = true;
  res.once('close', () => { restoringScreenshots = false; });
  next();
}, bigUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    if (!req.body.passphrase) return res.status(400).json({ error: 'Passphrase is required' });
    res.json(await screenshotBackup.restore(req.uploadedTo, req.body.passphrase));
  } catch (err) {
    console.error('[backup] screenshots restore error:', err.message);
    res.status(400).json({ error: err.message });
  } finally {
    fs.rm(req.uploadedTo, { force: true }, () => {});
  }
});

// Only for the other ClassGuard servers, which keep copies of the pictures.
// People open them through Screenshots, where every look is recorded.
router.get('/screenshot-files/:id', authenticate, requireSuperadmin, async (req, res) => {
  if (!req.fromCluster) return res.status(403).json({ error: 'Only for other ClassGuard servers' });
  try {
    const { rows: [row] } = UUID.test(req.params.id)
      ? await query('SELECT file_path, file_size FROM screenshots WHERE id = $1', [req.params.id]) : { rows: [] };
    if (!row || !(await screenshotFiles.has(row))) return res.status(404).json({ error: 'This server doesn\'t have that picture', missing: true });
    res.type('application/octet-stream').sendFile(screenshotFiles.fullPath(row.file_path));
  } catch (err) {
    console.error('[backup] screenshot file error:', err.message);
    res.status(500).json({ error: 'The picture could not be read' });
  }
});

// --- Restore points ----------------------------------------------------------
// Full copies on the primary server, and from there on every standby, for going back after an update. Making and
// deleting them can be given to a role. Going back is superadmin-only: it also
// brings back the roles, accounts and passwords of that time. There is no
// download, because a copy holds all student activity unencrypted.

// They live on the primary, but an admin can be signed in on a standby.
const onPrimary = (handler) => async (req, res) => {
  try {
    if (config.node.role === 'primary') return await handler(req, res);
    const primary = await findPrimary();
    if (!primary) return res.status(503).json({ error: 'The primary server is not known here yet. Try again shortly.' });
    const { status, data } = await primary.request({
      method: req.method,
      path: `/api/v1/backup${req.path}`,
      data: req.method === 'GET' ? undefined : { ...req.body, requested_by: req.user.userId },
      timeout: 10000,
      validateStatus: () => true,
    });
    res.status(status).json(data);
  } catch (err) {
    if (err instanceof restorePoints.Refused) return res.status(409).json({ error: err.message });
    console.error('[backup] restore point error:', err.message);
    res.status(500).json({ error: 'Something went wrong with the restore points. Check the server log.' });
  }
};

// Another ClassGuard server passes on who asked.
const requester = (req) => req.user.userId || req.body?.requested_by || null;

const listPoints = onPrimary(async (req, res) => {
  res.json({
    points: restorePoints.list(),
    copies: await restorePoints.copies(),
    task: await restorePoints.currentTask(),
    current_version: config.version,
  });
});
router.get('/restore-points', authenticate, requirePermission('restore_points'), listPoints);

// What this server itself holds, for when the primary is lost.
router.get('/restore-points/local', authenticate, requirePermission('restore_points'), (req, res) => {
  res.json({ server: config.node.id, role: config.node.role, points: restorePoints.list() });
});

router.post('/restore-points', authenticate, requirePermission('restore_points'), onPrimary(async (req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
  await restorePoints.queue('create', { note, requestedBy: requester(req) });
  res.status(202).json({ queued: true });
}));

// Before onPrimary, because the id becomes part of the address it calls.
const checkId = (req, res, next) =>
  (restorePoints.isId(req.params.id) ? next() : res.status(404).json({ error: 'No such restore point' }));

const withPoint = (kind) => onPrimary(async (req, res) => {
  let point = restorePoints.find(req.params.id);
  // One that only a standby still has can be deleted from here too.
  if (!point && kind === 'delete') {
    point = (await restorePoints.copies()).flatMap(s => s.points).find(p => p.id === req.params.id);
  }
  if (!point) return res.status(404).json({ error: 'This restore point no longer exists' });
  if (kind === 'restore') {
    if (req.body?.confirm !== 'RESTORE') return res.status(400).json({ error: 'Type RESTORE to confirm' });
    if (!point.restorable) return res.status(409).json({ error: 'The version of this restore point is unknown, so it can only be restored by hand' });
  }
  await restorePoints.queue(kind, { point, requestedBy: requester(req) });
  res.status(202).json({ queued: true });
});
router.delete('/restore-points/:id', authenticate, requirePermission('restore_points'), checkId, withPoint('delete'));
router.post('/restore-points/:id/restore', authenticate, requireSuperadmin, checkId, withPoint('restore'));
// The same for a slide picture or a video of a ClassPulse lesson.
router.get('/lesson-files', authenticate, requireSuperadmin, async (req, res) => {
  if (!req.fromCluster) return res.status(403).json({ error: 'Only for other ClassGuard servers' });
  const name = String(req.query.name);
  if (!(await lessonFiles.isThere(name))) return res.set('X-Missing', '1').status(404).json({ error: 'This server doesn\'t have that file' });
  res.type('application/octet-stream').sendFile(lessonFiles.place(name));
});

// --- Scheduled backups -------------------------------------------------------
// Everything below is hardcoded superadmin-only: scheduled files always carry
// env identity (JWT_SECRET / EXTENSION_SIGNING_KEY inside the encrypted
// payload), so handing one to a delegated exporter would be the same quiet
// privilege escalation the manual export path guards against per-caller.
const scheduledAuth = [authenticate, requireSuperadmin];

router.get('/scheduled', ...scheduledAuth, async (req, res) => {
  try {
    const settings = await scheduledBackup.getScheduleSettings();
    res.json({
      files: scheduledBackup.listBackupFiles(),
      screenshotFiles: scheduledBackup.listScreenshotFiles(),
      screenshotsProblem: scheduledBackup.screenshotsProblem(),
      lessonFiles: await lessonFiles.space(),
      passphraseSet: Boolean(settings.passphrase),
      schedule: {
        schedule:  settings.schedule,
        time:      settings.time,
        day:       settings.day,
        retention: settings.retention,
      },
    });
  } catch (err) {
    console.error('[backup] list error:', err.message);
    res.status(500).json({ error: 'Failed to list backups' });
  }
});

// Copies on an SFTP server. Super admins only, because it says where the backups go.
const sftpRoute = (work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (err) {
    if (err instanceof sftpBackup.Refused) return res.status(400).json({ error: err.message });
    console.error('[backup] SFTP error:', err.message);
    res.status(500).json({ error: 'Something went wrong with the SFTP server. Check the server log.' });
  }
};
router.get('/sftp', ...scheduledAuth, sftpRoute(() => sftpBackup.status()));
router.put('/sftp', ...scheduledAuth, sftpRoute(req => sftpBackup.save(req.body)));
router.post('/sftp/check', ...scheduledAuth, sftpRoute(async (req) => {
  const result = await sftpBackup.check(typeof req.body?.trust === 'string' ? req.body.trust : '');
  if (result.ok) sftpBackup.send(scheduledBackup.BACKUP_DIR).catch(err => console.error('[backup] SFTP error:', err.message));
  return result;
}));

router.post('/scheduled/run', ...scheduledAuth, async (req, res) => {
  try {
    const result = await scheduledBackup.runBackup();
    res.json(result);
  } catch (err) {
    console.error('[backup] run-now error:', err.message);
    res.status(400).json({ error: err.message });
  }
});

router.get('/scheduled/:name', ...scheduledAuth, (req, res) => {
  const full = scheduledBackup.resolveBackupFile(req.params.name);
  if (!full) return res.status(404).json({ error: 'No such backup' });
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${req.params.name}"`,
  });
  res.sendFile(full);
});

router.delete('/scheduled/:name', ...scheduledAuth, (req, res) => {
  if (!scheduledBackup.deleteBackup(req.params.name)) {
    return res.status(404).json({ error: 'No such backup' });
  }
  res.json({ deleted: req.params.name });
});

module.exports = router;
