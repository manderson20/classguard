const crypto   = require('crypto');
const { pool } = require('../db');
const config   = require('../config');
const snipeit  = require('./snipeit');
const google   = require('./google');
const mosyle   = require('./mosyle');
const logic    = require('./fleetSyncLogic');

// ---------------------------------------------------------------------------
// Fleet cross-sync -- keeps Snipe-IT complete and accurate from the MDMs
// (Google Admin for Chromebooks, Mosyle for Apple devices):
//   1. refreshes Google devices, Mosyle and Snipe-IT (live + archived) into
//      integration_devices,
//   2. plans the run with fleetSyncLogic.planCrossSync() (pure, unit tested),
//   3. creates in-use devices that are missing from Snipe-IT, writes Snipe-IT
//      asset tags to Google Admin / Mosyle, and fills or corrects Snipe-IT's
//      AUP field from Google Admin,
//   4. stores a report in fleet_sync_log (shown on Fleet -> Cross-Sync and
//      emailed to superadmins by the nightly job).
// Local integration_devices rows are only updated after the API write
// succeeds, so anything that failed is retried on the next run.
// ---------------------------------------------------------------------------

const LIST_CAP          = 500;   // per report list; counts are always complete
const CONSECUTIVE_FAILS = 10;    // stop a write phase after this many failures in a row
const SNIPE_MAX_AGE_MS  = 6 * 60 * 60 * 1000;
const RUN_LOCK_KEY      = 7_240_311; // pg advisory lock: one run at a time across HA nodes

const SETTING_KEYS = {
  defaultStatusId:    'fleet_default_snipeit_status_id',
  activeWindowDays:   'fleet_active_window_days',
  aupFieldName:       'fleet_aup_field_name',
  aupWriteback:       'fleet_aup_writeback',
  googleTagOverwrite: 'fleet_google_tag_overwrite',
  autoCreate:         'fleet_auto_create',
  maxCreatesPerRun:   'fleet_max_creates_per_run',
};

function parseBool(v, dflt) {
  if (v === null || v === undefined || v === '') return dflt;
  return v === true || v === 'true' || v === '1';
}

function parseIntOr(v, dflt, { min = 0, max = Infinity } = {}) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}

async function getFleetSettings() {
  const { rows } = await pool.query(
    `SELECT key, value FROM settings WHERE key = ANY($1)`,
    [Object.values(SETTING_KEYS)]
  );
  const v = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const d = logic.DEFAULT_SETTINGS;
  return {
    defaultStatusId:    parseInt(v[SETTING_KEYS.defaultStatusId], 10) || null,
    activeWindowDays:   parseIntOr(v[SETTING_KEYS.activeWindowDays], d.activeWindowDays, { min: 1, max: 3650 }),
    aupFieldName:       (v[SETTING_KEYS.aupFieldName] || '').trim() || d.aupFieldName,
    aupWriteback:       parseBool(v[SETTING_KEYS.aupWriteback], d.aupWriteback),
    googleTagOverwrite: parseBool(v[SETTING_KEYS.googleTagOverwrite], d.googleTagOverwrite),
    autoCreate:         parseBool(v[SETTING_KEYS.autoCreate], d.autoCreate),
    maxCreatesPerRun:   parseIntOr(v[SETTING_KEYS.maxCreatesPerRun], d.maxCreatesPerRun, { min: 0, max: 5000 }),
  };
}

// Partial update: only keys present in `body` are written.
async function setFleetSettings(body = {}) {
  for (const [field, key] of Object.entries(SETTING_KEYS)) {
    if (!(field in body)) continue;
    const raw = body[field];
    const value = raw === null || raw === undefined || raw === '' ? null : String(raw);
    await pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1,$2,NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, value]
    );
  }
}

async function getSettingValues(keys) {
  const { rows } = await pool.query(`SELECT key, value FROM settings WHERE key = ANY($1)`, [keys]);
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1,$2,NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]
  );
}

async function loadDevices() {
  const { rows } = await pool.query(
    `SELECT id, source, external_id, serial_number, device_name, device_model, os_type,
            status, last_seen, asset_tag, aup_date, aup_source, raw_data, snipe_archived
     FROM integration_devices
     WHERE serial_number IS NOT NULL AND serial_number != ''`
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Health checks -- the ways this job has silently done nothing before.
// level: 'error' (nothing or the wrong thing will happen), 'warn', 'info'.
// ---------------------------------------------------------------------------
function ageText(ms) {
  const h = Math.round(ms / 3_600_000);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)} days`;
}

async function getHealth() {
  const out = [];
  const cfg = await getFleetSettings();
  const s = await getSettingValues([
    'last_google_devices_sync', 'last_google_devices_error', 'last_snipeit_sync', 'last_snipeit_error',
    'last_mosyle_sync', 'last_mosyle_error', 'mosyle_access_token', 'snipeit_url',
  ]);
  const now = Date.now();

  const { rows: [nightly] } = await pool.query(
    `SELECT run_at, report FROM fleet_sync_log
     WHERE run_trigger = 'nightly' AND NOT dry_run ORDER BY run_at DESC LIMIT 1`
  );
  if (!nightly) {
    out.push({ level: 'warn', code: 'nightly_never_ran', message:
      'No nightly cross-sync has been recorded yet. It runs at 2:30 AM on the server with RUN_CRON_JOBS=true' +
      (config.node.runCronJobs ? '.' : ' (this server has RUN_CRON_JOBS=false).') });
  } else if (now - new Date(nightly.run_at).getTime() > 36 * 3_600_000) {
    out.push({ level: 'error', code: 'nightly_stale', message:
      `The nightly cross-sync last ran ${ageText(now - new Date(nightly.run_at).getTime())} ago. ` +
      'Check that one server has RUN_CRON_JOBS=true and look for "[fleet-nightly]" in its API log.' });
  }

  if (!s.snipeit_url && !process.env.SNIPEIT_URL) {
    out.push({ level: 'error', code: 'snipeit_not_configured', message: 'Snipe-IT is not configured (Integrations -> Snipe-IT).' });
  } else if (s.last_snipeit_error) {
    out.push({ level: 'error', code: 'snipeit_sync_error', message: `Last Snipe-IT sync failed: ${s.last_snipeit_error}` });
  }
  if (s.last_google_devices_error) {
    out.push({ level: 'error', code: 'google_sync_error', message: `Last Google device sync failed: ${s.last_google_devices_error}` });
  } else if (!s.last_google_devices_sync) {
    out.push({ level: 'warn', code: 'google_never_synced', message: 'Google Admin devices have never been synced, so Chromebooks are not checked.' });
  } else if (now - new Date(s.last_google_devices_sync).getTime() > 36 * 3_600_000) {
    out.push({ level: 'warn', code: 'google_sync_stale', message: `Google Admin devices were last synced ${ageText(now - new Date(s.last_google_devices_sync).getTime())} ago.` });
  }
  if (!s.mosyle_access_token && !process.env.MOSYLE_ACCESS_TOKEN) {
    out.push({ level: 'info', code: 'mosyle_not_configured', message: 'Mosyle is not configured, so Apple devices are not checked.' });
  } else if (s.last_mosyle_error) {
    out.push({ level: 'error', code: 'mosyle_sync_error', message: `Last Mosyle sync failed: ${s.last_mosyle_error}` });
  }

  if (!cfg.defaultStatusId) {
    out.push({ level: 'warn', code: 'no_default_status', message: 'No default Snipe-IT status is set; new assets get status id 1.' });
  }
  if (!cfg.autoCreate) {
    out.push({ level: 'info', code: 'auto_create_off', message: 'Auto-create is off: missing devices are reported, not added to Snipe-IT.' });
  }

  // Problems only the last real run could see (e.g. the Google write scope).
  for (const h of nightly?.report?.health || []) {
    if (h.fromRun && !out.some(o => o.code === h.code)) out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Report helpers
// ---------------------------------------------------------------------------
function newReport({ dryRun, trigger, cfg }) {
  return {
    version: 2,
    dryRun, trigger,
    startedAt: new Date().toISOString(), finishedAt: null,
    settings: { ...cfg },
    health: [],
    counts: {
      created: 0, aupFilled: 0, aupCorrected: 0, googleTagsWritten: 0, googleTagsOverwritten: 0,
      mosyleTagsWritten: 0, skipped: 0, needsReview: 0, errors: 0,
    },
    skippedByReason: {},
    created: [], aupChanges: [], googleTagWrites: [], mosyleTagWrites: [],
    skipped: [], needsReview: [], errors: [],
    truncated: {},
    stats: {},
  };
}

function finalizeReport(report) {
  report.finishedAt = new Date().toISOString();
  report.counts.skipped     = report.skipped.length;
  report.counts.needsReview = report.needsReview.length;
  report.counts.errors      = report.errors.length;
  report.skippedByReason = {};
  for (const s of report.skipped) report.skippedByReason[s.reason] = (report.skippedByReason[s.reason] || 0) + 1;
  for (const key of ['created', 'aupChanges', 'googleTagWrites', 'mosyleTagWrites', 'skipped', 'needsReview', 'errors']) {
    if (report[key].length > LIST_CAP) {
      report.truncated[key] = report[key].length;
      report[key] = report[key].slice(0, LIST_CAP);
    }
  }
  return report;
}

async function saveRun(report, actorId) {
  const c = report.counts;
  const { rows: [row] } = await pool.query(
    `INSERT INTO fleet_sync_log
       (created_in_snipeit, wrote_back_to_mosyle, wrote_back_to_google, skipped, errors, triggered_by,
        run_trigger, dry_run, aup_filled, aup_corrected, needs_review, report)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, run_at`,
    [c.created, c.mosyleTagsWritten, c.googleTagsWritten, c.skipped,
     report.errors.slice(0, 200), actorId || null,
     report.trigger, report.dryRun, c.aupFilled, c.aupCorrected, c.needsReview, JSON.stringify(report)]
  );
  return row;
}

// Legacy result shape (+ the report) for callers/logs.
function summarize(report, logRow) {
  return {
    id: logRow?.id || null,
    dryRun:            report.dryRun,
    createdInSnipeit:  report.counts.created,
    wroteBackToGoogle: report.counts.googleTagsWritten,
    wroteBackToMosyle: report.counts.mosyleTagsWritten,
    aupFilled:         report.counts.aupFilled,
    aupCorrected:      report.counts.aupCorrected,
    skipped:           report.counts.skipped,
    needsReview:       report.counts.needsReview,
    errors:            report.errors,
    health:            report.health,
    report,
  };
}

// ---------------------------------------------------------------------------
// Advisory lock so two nodes (or a nightly run and a button click) never run
// at once and double-create.
// ---------------------------------------------------------------------------
async function withRunLock(fn) {
  const client = await pool.connect();
  let locked = false;
  try {
    const { rows: [r] } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [RUN_LOCK_KEY]);
    locked = r.ok;
    if (!locked) return { busy: true };
    return { busy: false, value: await fn() };
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [RUN_LOCK_KEY]).catch(() => {});
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Model resolution for a planned create: majority vote first (computed in the
// plan), then an exact (case-insensitive) Snipe-IT model name match. Never a
// default model: an unknown model is skipped and reported.
// ---------------------------------------------------------------------------
async function resolveModelId(create, nameCache) {
  if (create.vote?.status === 'ok') {
    return { modelId: create.vote.modelId, modelName: create.vote.modelName, via: `vote ${create.vote.count}/${create.vote.total}` };
  }
  const name = (create.mdmModel || '').trim();
  if (name) {
    const key = logic.normModel(name);
    if (!nameCache.has(key)) {
      let hit = null;
      try {
        const models = await snipeit.listModels({ search: name });
        hit = models.find(m => logic.normModel(m.name) === key) || null;
      } catch (err) {
        console.warn(`[fleet-sync] model search "${name}" failed: ${err.message}`);
      }
      nameCache.set(key, hit);
    }
    const hit = nameCache.get(key);
    if (hit) return { modelId: hit.id, modelName: hit.name, via: 'name match' };
  }
  if (create.vote?.status === 'ambiguous') {
    return { modelId: null, reason: 'model_ambiguous',
      detail: create.vote.candidates.map(c => `${c.name} (${c.count})`).join(', ') };
  }
  return { modelId: null, reason: 'model_unresolved', detail: name ? `MDM model "${name}"` : 'MDM reports no model' };
}

function errText(err) {
  const d = err.response?.data;
  const detail = d?.messages || d?.error?.message || d?.error;
  return detail ? `${err.message}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : err.message;
}

// ---------------------------------------------------------------------------
// runCrossSync(actorId, { dryRun, trigger, failedSources, health })
//   failedSources: MDM sources whose refresh failed in this run (from
//   runFullSync) -- the plan won't act on their stale data.
// ---------------------------------------------------------------------------
async function runCrossSync(actorId, opts = {}) {
  const { dryRun = false, trigger = 'manual', failedSources = [], health = [] } = opts;
  const cfg    = await getFleetSettings();
  const report = newReport({ dryRun, trigger, cfg });
  report.health.push(...health);

  const locked = await withRunLock(() => doCrossSync(report, cfg, failedSources));
  if (locked.busy) {
    report.errors.push('Another cross-sync run was already in progress; this one did nothing.');
  }
  finalizeReport(report);
  const logRow = await saveRun(report, actorId);
  return summarize(report, logRow);
}

async function doCrossSync(report, cfg, failedSources) {
  const { dryRun } = report;
  const health = (level, code, message) => report.health.push({ level, code, message, fromRun: true });

  try {
    await snipeit.getClient();
  } catch (err) {
    report.errors.push(`Snipe-IT not reachable: ${err.message}`);
    health('error', 'snipeit_unreachable', `Snipe-IT not reachable: ${err.message}`);
    return;
  }

  // Never act on missing or old Snipe-IT data: every MDM device would look
  // missing and get created again.
  const { last_snipeit_sync: lastSnipe } = await getSettingValues(['last_snipeit_sync']);
  const rows = await loadDevices();
  const snipeCount = rows.filter(r => r.source === 'snipeit').length;
  if (!snipeCount || !lastSnipe || Date.now() - new Date(lastSnipe).getTime() > SNIPE_MAX_AGE_MS) {
    const msg = !snipeCount
      ? 'No Snipe-IT assets are synced into ClassGuard; refusing to run (everything would look missing).'
      : `Snipe-IT data is from ${lastSnipe || 'never'}; refusing to run on data older than 6h. Run the Snipe-IT sync first.`;
    report.errors.push(msg);
    health('error', 'snipeit_stale', msg);
    return;
  }

  const plan = logic.planCrossSync(rows, cfg, { failedSources });
  report.stats = plan.stats;
  report.skipped.push(...plan.skipped);
  report.needsReview.push(...plan.needsReview);
  if (plan.stats.aupNoField > 0 && cfg.aupWriteback) {
    const anyField = rows.some(r => r.source === 'snipeit' && logic.findCustomField(r.raw_data, cfg.aupFieldName));
    if (!anyField) {
      health('error', 'aup_field_missing',
        `No Snipe-IT asset has a custom field named "${cfg.aupFieldName}", so no AUP dates were written. Check the AUP field name setting.`);
    }
  }

  // Google write scope preflight (a token request, not a write -- also runs on dry runs).
  let googleWritable = !failedSources.includes('google_admin');
  const needsGoogle = plan.googleTagWrites.length > 0 || plan.creates.some(c => c.googleRow);
  if (googleWritable && needsGoogle) {
    const scope = await google.checkChromeosWriteScope();
    if (!scope.ok) {
      googleWritable = false;
      const msg = 'Google Admin rejected the read/write scope https://www.googleapis.com/auth/admin.directory.device.chromeos ' +
        `(${scope.error}). Add it to the service account's domain-wide delegation in Google Admin; ` +
        'until then no asset IDs are written to Google.';
      report.errors.push(msg);
      health('error', 'google_write_scope', msg);
    }
  }

  const mosyleQueue = []; // { rowId, serialNumber, osType, assetTag }

  // ---- Creates ------------------------------------------------------------
  let creates = plan.creates;
  if (cfg.maxCreatesPerRun > 0 && creates.length > cfg.maxCreatesPerRun) {
    const msg = `${creates.length} devices qualify for creation, more than the safety cap of ${cfg.maxCreatesPerRun} per run. ` +
      'Nothing was created. Check the list (Preview), then raise the cap or create them yourself.';
    health('error', 'over_create_cap', msg);
    for (const c of creates) report.skipped.push({ ...logic.describeCreate(c), reason: 'over_create_cap', detail: null });
    creates = [];
  }

  const nameCache = new Map();
  for (const c of creates) {
    const model = await resolveModelId(c, nameCache);
    if (!model.modelId) {
      report.skipped.push({ ...logic.describeCreate(c), reason: model.reason, detail: model.detail });
      continue;
    }
    const aupCol = c.aup ? c.aupColumnByModel.get(model.modelId) : null;
    const entry = {
      ...logic.describeCreate(c), modelId: model.modelId, modelName: model.modelName, modelVia: model.via,
      aupSet: aupCol ? c.aup : null, assetTag: null,
    };
    if (dryRun) { report.created.push(entry); report.counts.created++; continue; }

    let created;
    try {
      created = await snipeit.createAsset({
        name:     c.name,
        serial:   c.serial,
        modelId:  model.modelId,
        statusId: cfg.defaultStatusId || 1,
        customFields: aupCol ? { [aupCol]: c.aup } : {},
      });
    } catch (err) {
      report.errors.push(`${c.serial} create in Snipe-IT: ${errText(err)}`);
      continue;
    }
    const assetTag = created?.asset_tag || null;
    entry.assetTag = assetTag;
    report.created.push(entry);
    report.counts.created++;

    // Record it locally right away, so a second run before the next Snipe-IT
    // sync can't create it again.
    if (created?.id) {
      await pool.query(
        `INSERT INTO integration_devices (source, external_id, serial_number, device_name, device_model,
            asset_tag, status, raw_data, snipe_archived, synced_at)
         VALUES ('snipeit',$1,$2,$3,$4,$5,'created by cross-sync',$6,false,NOW())
         ON CONFLICT (source, external_id) DO NOTHING`,
        [String(created.id), c.serial, created.name || c.name || null, model.modelName, assetTag,
         JSON.stringify({ id: created.id, asset_tag: assetTag, serial: c.serial, model: { id: model.modelId, name: model.modelName } })]
      ).catch(err => console.warn(`[fleet-sync] local insert for ${c.serial}: ${err.message}`));
    }

    if (!assetTag) {
      report.errors.push(`${c.serial}: created in Snipe-IT but no asset tag came back; tag not written to the MDM.`);
      continue;
    }
    if (c.googleRow && googleWritable) {
      plan.googleTagWrites.push({ serial: c.serial, rowId: c.googleRow.id, deviceId: c.googleRow.deviceId, from: c.googleRow.current, to: assetTag, archived: false });
    }
    if (c.mosyleRow) {
      plan.mosyleTagWrites.push({ serial: c.serial, rowId: c.mosyleRow.id, osType: c.mosyleRow.osType, to: assetTag });
    }
  }

  // ---- Google asset IDs (Snipe-IT tag is authoritative) --------------------
  if (googleWritable) {
    let fails = 0;
    for (const w of plan.googleTagWrites) {
      const entry = { serial: w.serial, from: w.from, to: w.to, archived: !!w.archived };
      if (dryRun) {
        report.googleTagWrites.push(entry);
        report.counts.googleTagsWritten++;
        if (w.from) report.counts.googleTagsOverwritten++;
        continue;
      }
      try {
        await google.updateChromebookAssetId(w.deviceId, w.to);
        fails = 0;
        await pool.query(
          `UPDATE integration_devices
             SET asset_tag = $1, device_name = $1,
                 raw_data = jsonb_set(COALESCE(raw_data, '{}'::jsonb), '{annotatedAssetId}', to_jsonb($1::text))
           WHERE id = $2`,
          [w.to, w.rowId]
        );
        report.googleTagWrites.push(entry);
        report.counts.googleTagsWritten++;
        if (w.from) {
          report.counts.googleTagsOverwritten++;
          console.log(`[fleet-sync] Google asset ID ${w.serial}: "${w.from}" -> "${w.to}"`);
        }
      } catch (err) {
        report.errors.push(`${w.serial} Google asset ID: ${errText(err)}`);
        if (++fails >= CONSECUTIVE_FAILS) {
          health('error', 'google_write_failing', `Stopped writing Google asset IDs after ${fails} failures in a row (last: ${errText(err)}).`);
          break;
        }
      }
    }
  }

  // ---- AUP dates into Snipe-IT ---------------------------------------------
  {
    let fails = 0;
    for (const w of plan.aupWrites) {
      const entry = { serial: w.serial, assetTag: w.assetTag, from: w.from, to: w.to, kind: w.kind, archived: !!w.archived };
      const count = () => { if (w.kind === 'fill') report.counts.aupFilled++; else report.counts.aupCorrected++; };
      if (dryRun) { report.aupChanges.push(entry); count(); continue; }
      try {
        await snipeit.updateAsset(w.snipeId, { [w.dbColumn]: w.to });
        fails = 0;
        await pool.query(
          `UPDATE integration_devices
             SET raw_data = jsonb_set(raw_data, ARRAY['custom_fields', $2::text, 'value'], to_jsonb($1::text))
           WHERE id = $3 AND raw_data ? 'custom_fields' AND raw_data->'custom_fields' ? $2::text`,
          [w.to, w.label, w.rowId]
        );
        report.aupChanges.push(entry);
        count();
      } catch (err) {
        report.errors.push(`${w.serial} (${w.assetTag || 'no tag'}) AUP update: ${errText(err)}`);
        if (++fails >= CONSECUTIVE_FAILS) {
          health('error', 'aup_write_failing', `Stopped writing AUP dates after ${fails} failures in a row (last: ${errText(err)}).`);
          break;
        }
      }
    }
  }

  // ---- Mosyle asset tags (fill blanks only), batched per OS family ----------
  for (const w of plan.mosyleTagWrites) mosyleQueue.push({ rowId: w.rowId, serialNumber: w.serial, osType: w.osType, assetTag: w.to });
  if (mosyleQueue.length > 0) {
    if (dryRun) {
      for (const q of mosyleQueue) {
        report.mosyleTagWrites.push({ serial: q.serialNumber, to: q.assetTag });
        report.counts.mosyleTagsWritten++;
      }
    } else {
      let pushResults;
      try {
        pushResults = await mosyle.pushAssetTags(
          mosyleQueue.map(q => ({ serialNumber: q.serialNumber, osType: q.osType, assetTag: q.assetTag }))
        );
      } catch (err) {
        report.errors.push(`Mosyle asset-tag push failed: ${err.message}`);
        pushResults = mosyleQueue.map(q => ({ serialNumber: q.serialNumber, ok: false, error: err.message }));
      }
      const bySerial = new Map(pushResults.map(r => [r.serialNumber, r]));
      for (const q of mosyleQueue) {
        const r = bySerial.get(q.serialNumber);
        if (r?.ok) {
          await pool.query(`UPDATE integration_devices SET asset_tag=$1 WHERE id=$2`, [q.assetTag, q.rowId]);
          report.mosyleTagWrites.push({ serial: q.serialNumber, to: q.assetTag });
          report.counts.mosyleTagsWritten++;
        } else {
          report.errors.push(`${q.serialNumber} Mosyle asset-tag push: ${r?.error || 'unknown error'}`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Refresh every configured source, then cross-sync. Used by the nightly job
// and by the Run / Preview buttons, so a run never acts on stale data.
// ---------------------------------------------------------------------------
async function recordSourceSync(key, fn) {
  try {
    const n = await fn();
    await setSetting(`last_${key}_error`, '');
    return { ok: true, count: n };
  } catch (err) {
    await setSetting(`last_${key}_error`, err.message).catch(() => {});
    return { ok: false, error: err.message };
  }
}

async function runFullSync({ actorId = null, trigger = 'manual', dryRun = false } = {}) {
  const health = [];
  const failedSources = [];
  const tag = trigger === 'nightly' ? '[fleet-nightly]' : '[fleet-sync]';

  const { rows: [g] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM settings WHERE key = 'google_service_account_json' AND COALESCE(value, '') <> '') AS ok`
  );
  const googleConfigured = !!(g?.ok || process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH);
  if (googleConfigured) {
    const r = await recordSourceSync('google_devices', () => google.syncDevices(actorId));
    console.log(`${tag} Google devices sync: ${r.ok ? `${r.count} devices` : `FAILED ${r.error}`}`);
    if (!r.ok) {
      failedSources.push('google_admin');
      health.push({ level: 'error', code: 'google_sync_error', message: `Google device sync failed: ${r.error}. No Chromebook changes were made.`, fromRun: true });
    }
  } else {
    failedSources.push('google_admin');
  }

  const mCfg = await mosyle.getConfig();
  if (mCfg.token) {
    const r = await recordSourceSync('mosyle', () => mosyle.syncDevices());
    console.log(`${tag} Mosyle sync: ${r.ok ? `${r.count} devices` : `FAILED ${r.error}`}`);
    if (!r.ok) {
      failedSources.push('mosyle');
      health.push({ level: 'error', code: 'mosyle_sync_error', message: `Mosyle sync failed: ${r.error}. No Apple device changes were made.`, fromRun: true });
    }
  } else {
    failedSources.push('mosyle');
  }

  const s = await recordSourceSync('snipeit', () => snipeit.syncAssets());
  console.log(`${tag} Snipe-IT sync: ${s.ok ? `${s.count} assets (live + archived)` : `FAILED ${s.error}`}`);
  if (!s.ok) {
    // Cross-sync refuses to run on stale Snipe-IT data (see doCrossSync).
    health.push({ level: 'error', code: 'snipeit_sync_error', message: `Snipe-IT sync failed: ${s.error}`, fromRun: true });
  }

  const result = await runCrossSync(actorId, { dryRun, trigger, failedSources, health });
  console.log(`${tag} cross-sync ${dryRun ? '(dry run) ' : ''}done: ` + JSON.stringify({
    created: result.createdInSnipeit, google: result.wroteBackToGoogle, mosyle: result.wroteBackToMosyle,
    aupFilled: result.aupFilled, aupCorrected: result.aupCorrected, skipped: result.skipped,
    needsReview: result.needsReview, errors: result.errors.length,
  }));
  for (const h of result.health.filter(h => h.level === 'error')) console.error(`${tag} ${h.message}`);
  return result;
}

// ---------------------------------------------------------------------------
// Current gaps, from the last synced data, using the same plan as a run (but
// no Snipe-IT model name search). For the Cross-Sync page.
// ---------------------------------------------------------------------------
async function getGaps() {
  const cfg  = await getFleetSettings();
  const rows = await loadDevices();
  const plan = logic.planCrossSync(rows, cfg);
  const cap  = list => list.slice(0, 1000);
  return {
    generatedAt: new Date().toISOString(),
    stats: plan.stats,
    counts: {
      wouldCreate:     plan.creates.length,
      skipped:         plan.skipped.length,
      needsReview:     plan.needsReview.length,
      googleTagWrites: plan.googleTagWrites.length,
      aupWrites:       plan.aupWrites.length,
      mosyleTagWrites: plan.mosyleTagWrites.length,
    },
    creates: cap(plan.creates.map(c => {
      const d = logic.describeCreate(c);
      const model = c.vote?.status === 'ok' ? `${c.vote.modelName} (vote ${c.vote.count}/${c.vote.total})`
        : c.vote?.status === 'ambiguous' ? 'ambiguous vote; name search at run time'
        : 'no vote; name search at run time';
      return { ...d, vote: undefined, snipeModel: model };
    })),
    skipped:     cap(plan.skipped),
    needsReview: cap(plan.needsReview),
    googleTagWrites: cap(plan.googleTagWrites.map(({ serial, from, to, archived }) => ({ serial, from, to, archived }))),
    aupWrites:   cap(plan.aupWrites.map(({ serial, assetTag, from, to, kind, archived }) => ({ serial, assetTag, from, to, kind, archived }))),
    mosyleTagWrites: cap(plan.mosyleTagWrites.map(({ serial, to }) => ({ serial, to }))),
    reasons: logic.REASONS,
  };
}

// ---------------------------------------------------------------------------
// Alerting. Emails superadmins after a nightly run when it changed something,
// hit an error, or the set of things needing a human changed. A monthly
// digest goes out on the 1st regardless.
// ---------------------------------------------------------------------------
function alertSignature(report) {
  const parts = [
    ...report.health.filter(h => h.level === 'error').map(h => `h:${h.code}`),
    ...report.needsReview.map(r => `r:${r.serial}:${r.reason}`),
    ...report.skipped.filter(s => ['model_unresolved', 'model_ambiguous', 'duplicate_snipeit_serial', 'over_create_cap'].includes(s.reason))
      .map(s => `s:${s.serial}:${s.reason}`),
  ].sort();
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
}

async function alertAfterRun(result) {
  const mailer = require('./mailer');
  const report = result.report;
  const c = report.counts;
  const changed = c.created + c.aupFilled + c.aupCorrected + c.googleTagsWritten + c.mosyleTagsWritten > 0;
  const sig = alertSignature(report);
  const { fleet_last_alert_signature: lastSig } = await getSettingValues(['fleet_last_alert_signature']);
  await setSetting('fleet_last_alert_signature', sig);
  if (!changed && report.errors.length === 0 && sig === lastSig) return { sent: false, reason: 'nothing new' };
  return mailer.sendFleetSyncReport(report, { runId: result.id });
}

async function sendMonthlyDigest() {
  const mailer = require('./mailer');
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS runs,
            COALESCE(SUM(created_in_snipeit),0)::int AS created,
            COALESCE(SUM(aup_filled),0)::int AS aup_filled,
            COALESCE(SUM(aup_corrected),0)::int AS aup_corrected,
            COALESCE(SUM(wrote_back_to_google),0)::int AS google,
            COALESCE(SUM(wrote_back_to_mosyle),0)::int AS mosyle,
            COUNT(*) FILTER (WHERE array_length(errors,1) > 0)::int AS runs_with_errors
     FROM fleet_sync_log
     WHERE run_trigger = 'nightly' AND NOT dry_run AND run_at > NOW() - INTERVAL '1 month'`
  );
  const { rows: [latest] } = await pool.query(
    `SELECT report FROM fleet_sync_log WHERE run_trigger='nightly' AND NOT dry_run ORDER BY run_at DESC LIMIT 1`
  );
  return mailer.sendFleetMonthlyDigest(rows[0], latest?.report || null);
}

module.exports = {
  getFleetSettings, setFleetSettings, getGaps, getHealth, runCrossSync, runFullSync,
  alertAfterRun, sendMonthlyDigest, resolveModelId,
};
