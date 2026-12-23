// ---------------------------------------------------------------------------
// Fleet cross-sync planning: pure functions, no database or API calls, so the
// matching / model-vote / AUP rules can be unit tested (test/fleetSyncLogic.test.js).
// services/fleetSync.js loads integration_devices rows, calls planCrossSync(),
// and carries out the plan.
//
// Rules (agreed with the district's inventory owner):
//   - A serial counts as "in Snipe-IT" if it matches a live OR archived asset.
//     Archived assets are never re-created.
//   - A serial that matches more than one Snipe-IT asset is skipped and
//     reported, never touched.
//   - A device missing from Snipe-IT is only auto-created when the MDM shows it
//     in use: Google status ACTIVE (or Mosyle enrolled) AND a check-in within
//     activeWindowDays. Everything else is reported, not created.
//   - The Snipe-IT model comes from a majority vote of the models already used
//     by Snipe-IT assets whose MDM model string matches. Name search is the
//     caller's fallback; there is no silent "default model".
//   - Snipe-IT's asset tag is authoritative for Google Admin's asset ID
//     (overwrite on mismatch). For Mosyle it only fills a blank tag; a
//     different existing Mosyle tag is reported for review.
//   - The Snipe-IT AUP field holds "Month YYYY" from the per-device Google
//     Admin date only; compared by month and year.
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS = Object.freeze({
  activeWindowDays:   60,
  aupFieldName:       'Google AUP End Date',
  aupWriteback:       true,
  googleTagOverwrite: true,
  autoCreate:         true,
  maxCreatesPerRun:   25,
});

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const DAY_MS = 86_400_000;

// Mosyle device states that mean "not an enrolled, in-use device".
const MOSYLE_INACTIVE_RE = /unenroll|removed|deleted|wiped|retired|limbo|pending|awaiting|not.?enrolled/i;

// Reason codes used in skipped / needsReview entries. Kept here so the UI,
// the email and the tests all use the same wording.
const REASONS = Object.freeze({
  google_not_active:       'Not ACTIVE in Google Admin',
  mosyle_not_enrolled:     'Not enrolled in Mosyle',
  no_checkin:              'No check-in time from the MDM',
  stale:                   'No check-in within the active window',
  duplicate_snipeit_serial:'Serial matches more than one Snipe-IT asset',
  model_unresolved:        'No Snipe-IT model could be matched',
  model_ambiguous:         'Existing Snipe-IT assets of this MDM model use different models with no majority',
  auto_create_disabled:    'Auto-create is turned off',
  over_create_cap:         'More new devices than the per-run safety cap',
  source_sync_failed:      "This run's MDM refresh failed, so its data may be stale",
  archived_but_active:     'Archived in Snipe-IT but recently active in the MDM',
  mosyle_tag_mismatch:     'Mosyle asset tag differs from Snipe-IT',
  google_tag_mismatch:     'Google asset ID differs from Snipe-IT (overwrite is off)',
  aup_unreadable:          'Snipe-IT AUP value could not be read as a month and year',
});

function normSerial(s) {
  return String(s ?? '').trim().toUpperCase();
}

function normModel(s) {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function monthIndex(name) {
  const n = String(name).toLowerCase().replace(/\.$/, '');
  if (n.length < 3) return null;
  if (n === 'sept') return 9;
  const i = MONTHS.findIndex(m => m.toLowerCase().startsWith(n) && (n.length === 3 || m.toLowerCase() === n));
  return i >= 0 ? i + 1 : null;
}

function mkMonthYear(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month };
}

// Reads a month + year out of the shapes the AUP field has been seen in:
// "June 2029", "Jun 2029", "Jun. 2029", "June 1, 2029", "2029-06", "2029-06-01",
// "6/2029", "6/1/2029", and JS Dates (pg returns DATE columns as a local-midnight
// Date, so local getters are the right ones).
function parseMonthYear(value) {
  if (value == null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return mkMonthYear(value.getFullYear(), value.getMonth() + 1);
  }
  const s = String(value).trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?(?:[T ].*)?$/);
  if (m) return mkMonthYear(+m[1], +m[2]);

  m = s.match(/^(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})$/);
  if (m) return mkMonthYear(+m[2], +m[1]);

  m = s.match(/^([A-Za-z]+\.?),?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(\d{4})$/);
  if (m) {
    const month = monthIndex(m[1]);
    return month ? mkMonthYear(+m[2], month) : null;
  }
  return null;
}

function formatMonthYear(value) {
  const my = parseMonthYear(value);
  return my ? `${MONTHS[my.month - 1]} ${my.year}` : null;
}

function sameMonthYear(a, b) {
  const x = parseMonthYear(a);
  const y = parseMonthYear(b);
  return !!(x && y && x.year === y.year && x.month === y.month);
}

// Accepts a Date, an ISO string, or a Unix timestamp in seconds or ms
// (Mosyle sends seconds as strings, Google sends ms).
function toDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number' || /^\d+$/.test(String(v).trim())) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n < 1e12 ? n * 1000 : n);
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function daysSince(date, now) {
  return Math.floor((now.getTime() - date.getTime()) / DAY_MS);
}

function latestDate(values) {
  let best = null;
  for (const v of values) {
    const d = toDate(v);
    if (d && (!best || d > best)) best = d;
  }
  return best;
}

// Mosyle check-in time: the synced last_seen column if present, else the
// newest of the timestamps Mosyle's listdevices returns.
function mosyleLastCheckin(row) {
  const raw = row.raw_data || {};
  return latestDate([row.last_seen, raw.date_last_beat, raw.date_checkin, raw.last_beat, raw.date_info]);
}

function lastCheckin(row) {
  if (row.source === 'mosyle') return mosyleLastCheckin(row);
  return latestDate([row.last_seen, row.raw_data?.lastSync]);
}

// Is this MDM device in use, i.e. a candidate for auto-creating in Snipe-IT?
function mdmEligibility(row, { activeWindowDays = DEFAULT_SETTINGS.activeWindowDays, now = new Date() } = {}) {
  const lastSeen = lastCheckin(row);
  const base = { source: row.source, lastSeen: lastSeen ? lastSeen.toISOString() : null };

  if (row.source === 'google_admin') {
    const status = String(row.status || '').toUpperCase();
    if (status !== 'ACTIVE') {
      return { ...base, eligible: false, reason: 'google_not_active', detail: `Google status ${status || 'unknown'}` };
    }
  } else if (row.source === 'mosyle') {
    if (row.status && MOSYLE_INACTIVE_RE.test(String(row.status))) {
      return { ...base, eligible: false, reason: 'mosyle_not_enrolled', detail: `Mosyle status ${row.status}` };
    }
  }

  if (!lastSeen) return { ...base, eligible: false, reason: 'no_checkin', detail: null };
  const age = daysSince(lastSeen, now);
  if (age > activeWindowDays) {
    return { ...base, eligible: false, reason: 'stale', detail: `last check-in ${age} days ago` };
  }
  return { ...base, eligible: true, reason: null, detail: null };
}

function isSnipeArchived(row) {
  if (row.snipe_archived) return true;
  return String(row.raw_data?.status_label?.status_meta || '').toLowerCase() === 'archived';
}

function groupBySerial(rows) {
  const groups = new Map();
  for (const r of rows) {
    const s = normSerial(r.serial_number);
    if (!s) continue;
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(r);
  }
  return groups;
}

function mostRecent(rows) {
  if (rows.length <= 1) return rows[0] || null;
  return [...rows].sort((a, b) => (lastCheckin(b)?.getTime() || 0) - (lastCheckin(a)?.getTime() || 0))[0];
}

// ---------------------------------------------------------------------------
// Model vote. For every serial that is in exactly one Snipe-IT asset and in an
// MDM, count (MDM model string -> Snipe-IT model). Archived assets vote too:
// they are the same hardware.
// ---------------------------------------------------------------------------
function buildModelVotes(groups) {
  const votes = new Map(); // normModel(mdm) -> Map(snipeModelId -> { id, name, count })
  for (const rows of groups.values()) {
    const snipe = rows.filter(r => r.source === 'snipeit');
    if (snipe.length !== 1) continue;
    const model = snipe[0].raw_data?.model;
    const modelId = parseInt(model?.id, 10);
    if (!modelId) continue;
    const mdmModels = new Set(rows.filter(r => r.source !== 'snipeit' && r.device_model).map(r => normModel(r.device_model)));
    for (const key of mdmModels) {
      if (!votes.has(key)) votes.set(key, new Map());
      const tally = votes.get(key);
      const entry = tally.get(modelId) || { id: modelId, name: model?.name || snipe[0].device_model || null, count: 0 };
      entry.count++;
      tally.set(modelId, entry);
    }
  }
  return votes;
}

// Returns { status: 'ok', modelId, modelName, count, total } when one Snipe-IT
// model has a strict majority (> 50%) of the votes for this MDM model;
// { status: 'ambiguous', candidates } when votes exist but none has a majority;
// { status: 'none' } when no existing asset has this MDM model.
function voteModel(votes, mdmModel) {
  const tally = votes.get(normModel(mdmModel));
  if (!tally || tally.size === 0) return { status: 'none' };
  const entries = [...tally.values()].sort((a, b) => b.count - a.count);
  const total = entries.reduce((n, e) => n + e.count, 0);
  const top = entries[0];
  if (top.count * 2 > total) {
    return { status: 'ok', modelId: top.id, modelName: top.name, count: top.count, total };
  }
  return { status: 'ambiguous', total, candidates: entries.map(e => ({ id: e.id, name: e.name, count: e.count })) };
}

// Find the AUP custom field on one Snipe-IT asset. The API keys custom_fields
// by the field's display name, with the DB column in `.field`; the setting may
// be either. Returns null when the asset's fieldset doesn't include it.
function findCustomField(snipeRaw, fieldName) {
  const cf = snipeRaw?.custom_fields;
  if (!cf || typeof cf !== 'object' || !fieldName) return null;
  const want = String(fieldName).trim().toLowerCase();
  for (const [label, f] of Object.entries(cf)) {
    const col = f && typeof f === 'object' ? f.field : null;
    if (label.trim().toLowerCase() === want || String(col || '').toLowerCase() === want) {
      return { label, dbColumn: col || null, value: f?.value ?? null };
    }
  }
  return null;
}

// Snipe-IT model id -> AUP DB column, for models whose fieldset has the field
// (seen on at least one existing asset). Used to set AUP at create time.
function aupFieldByModel(groups, fieldName) {
  const out = new Map();
  for (const rows of groups.values()) {
    for (const r of rows) {
      if (r.source !== 'snipeit') continue;
      const modelId = parseInt(r.raw_data?.model?.id, 10);
      if (!modelId || out.has(modelId)) continue;
      const f = findCustomField(r.raw_data, fieldName);
      if (f?.dbColumn) out.set(modelId, f.dbColumn);
    }
  }
  return out;
}

function googleAupMonthYear(googleRow) {
  if (!googleRow || googleRow.aup_source !== 'google_admin' || !googleRow.aup_date) return null;
  return formatMonthYear(googleRow.aup_date);
}

// ---------------------------------------------------------------------------
// planCrossSync(rows, settings, { now, failedSources })
//   rows: integration_devices rows (source, external_id, serial_number,
//         device_name, device_model, os_type, status, last_seen, asset_tag,
//         aup_date, aup_source, raw_data, snipe_archived)
//   failedSources: MDM sources whose refresh failed this run -- nothing is
//         created or written from their (possibly stale) data.
// ---------------------------------------------------------------------------
function planCrossSync(rows, settings = {}, { now = new Date(), failedSources = [] } = {}) {
  const cfg    = { ...DEFAULT_SETTINGS, ...settings };
  const failed = new Set(failedSources);
  const groups = groupBySerial(rows);
  const votes  = buildModelVotes(groups);
  const aupCols = aupFieldByModel(groups, cfg.aupFieldName);

  const plan = {
    creates: [], googleTagWrites: [], mosyleTagWrites: [], aupWrites: [],
    skipped: [], needsReview: [],
    stats: { serials: 0, inSnipe: 0, archivedInSnipe: 0, aupNoField: 0 },
  };

  for (const [serial, deviceRows] of groups) {
    const snipeRows  = deviceRows.filter(r => r.source === 'snipeit');
    const googleRow  = mostRecent(deviceRows.filter(r => r.source === 'google_admin'));
    const mosyleRow  = mostRecent(deviceRows.filter(r => r.source === 'mosyle'));
    if (!googleRow && !mosyleRow) continue; // Snipe-IT only: not ours to judge
    plan.stats.serials++;

    const ref = mosyleRow || googleRow;
    const evals = [mosyleRow, googleRow].filter(Boolean)
      .map(r => ({ row: r, ...mdmEligibility(r, { activeWindowDays: cfg.activeWindowDays, now }) }));
    const active = evals.find(e => e.eligible) || null;
    const info = {
      serial,
      deviceName:  ref.device_name || null,
      deviceModel: ref.device_model || null,
      osType:      ref.os_type || null,
      sources:     [...new Set(deviceRows.map(r => r.source))],
      lastSeen:    (active || evals[0]).lastSeen,
    };

    if (snipeRows.length > 1) {
      plan.skipped.push({
        ...info, reason: 'duplicate_snipeit_serial',
        detail: `Snipe-IT assets ${snipeRows.map(r => r.asset_tag || `#${r.external_id}`).join(', ')}`,
      });
      continue;
    }

    // ---- Not in Snipe-IT -------------------------------------------------
    if (snipeRows.length === 0) {
      if (!active) {
        const e = evals[0];
        plan.skipped.push({ ...info, source: e.source, reason: e.reason, detail: e.detail });
        continue;
      }
      if (failed.has(active.source)) {
        plan.skipped.push({ ...info, source: active.source, reason: 'source_sync_failed', detail: active.source });
        continue;
      }
      if (!cfg.autoCreate) {
        plan.skipped.push({ ...info, source: active.source, reason: 'auto_create_disabled', detail: null });
        continue;
      }
      const vote = voteModel(votes, active.row.device_model);
      plan.creates.push({
        ...info,
        source:     active.source,
        name:       active.source === 'mosyle' ? (active.row.device_name || null) : null,
        mdmModel:   active.row.device_model || null,
        vote,
        aup:        googleAupMonthYear(googleRow),
        aupColumnByModel: aupCols,
        googleRow:  googleRow && !failed.has('google_admin') ? { id: googleRow.id, deviceId: googleRow.external_id, current: googleRow.raw_data?.annotatedAssetId || null } : null,
        mosyleRow:  mosyleRow && !failed.has('mosyle') ? { id: mosyleRow.id, osType: mosyleRow.os_type } : null,
      });
      continue;
    }

    // ---- In Snipe-IT (live or archived) ----------------------------------
    const snipe    = snipeRows[0];
    const archived = isSnipeArchived(snipe);
    const tag      = snipe.asset_tag ? String(snipe.asset_tag).trim() : null;
    plan.stats.inSnipe++;
    if (archived) plan.stats.archivedInSnipe++;

    if (archived && active) {
      plan.needsReview.push({
        ...info, reason: 'archived_but_active', assetTag: tag, source: active.source,
        detail: `${active.source === 'google_admin' ? 'Google' : 'Mosyle'} check-in ${active.lastSeen ? active.lastSeen.slice(0, 10) : 'unknown'}`,
      });
    }

    if (tag && googleRow && !failed.has('google_admin')) {
      const current = String(googleRow.raw_data?.annotatedAssetId ?? '').trim();
      if (current !== tag) {
        if (!current || cfg.googleTagOverwrite) {
          plan.googleTagWrites.push({ serial, rowId: googleRow.id, deviceId: googleRow.external_id, from: current || null, to: tag, archived });
        } else {
          plan.needsReview.push({ ...info, reason: 'google_tag_mismatch', assetTag: tag, detail: `Google has ${current}` });
        }
      }
    }

    if (tag && mosyleRow && !failed.has('mosyle')) {
      const current = String(mosyleRow.raw_data?.asset_tag ?? mosyleRow.asset_tag ?? '').trim();
      if (!current) {
        plan.mosyleTagWrites.push({ serial, rowId: mosyleRow.id, osType: mosyleRow.os_type, to: tag });
      } else if (current !== tag) {
        plan.needsReview.push({ ...info, reason: 'mosyle_tag_mismatch', assetTag: tag, detail: `Mosyle has ${current}` });
      }
    }

    const wantAup = cfg.aupWriteback && !failed.has('google_admin') ? googleAupMonthYear(googleRow) : null;
    if (wantAup) {
      const field = findCustomField(snipe.raw_data, cfg.aupFieldName);
      if (!field || !field.dbColumn) {
        plan.stats.aupNoField++;
      } else {
        const currentText = field.value == null ? '' : String(field.value).trim();
        if (!currentText) {
          plan.aupWrites.push({ serial, snipeId: snipe.external_id, rowId: snipe.id, assetTag: tag, label: field.label, dbColumn: field.dbColumn, from: null, to: wantAup, kind: 'fill', archived });
        } else if (!sameMonthYear(currentText, wantAup)) {
          plan.aupWrites.push({ serial, snipeId: snipe.external_id, rowId: snipe.id, assetTag: tag, label: field.label, dbColumn: field.dbColumn, from: currentText, to: wantAup, kind: 'correct', archived });
          if (!parseMonthYear(currentText)) {
            plan.needsReview.push({ ...info, reason: 'aup_unreadable', assetTag: tag, detail: `was "${currentText}", set to ${wantAup}` });
          }
        }
      }
    }
  }

  return plan;
}

// Serializable view of a planned create (drops the shared lookup map).
function describeCreate(c) {
  const { aupColumnByModel: _m, googleRow: _g, mosyleRow: _r, ...rest } = c;
  return rest;
}

// 429 handling for Snipe-IT: honour Retry-After (seconds or HTTP date), else
// back off 2s, 4s, 8s... capped at 60s.
function retryDelayMs(attempt, retryAfter, now = Date.now()) {
  if (retryAfter != null && retryAfter !== '') {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(Math.max(secs * 1000, 1000), 120_000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.min(Math.max(at - now, 1000), 120_000);
  }
  return Math.min(2000 * 2 ** Math.max(attempt - 1, 0), 60_000);
}

// ---------------------------------------------------------------------------
// Plain-text email body for a run report (nightly alert).
// ---------------------------------------------------------------------------
const ACTIONABLE_SKIPS = ['model_unresolved', 'model_ambiguous', 'duplicate_snipeit_serial', 'over_create_cap', 'source_sync_failed'];

function formatReportText(report, { maxRows = 40 } = {}) {
  const c = report.counts || {};
  const lines = [];
  const list = (title, rows, fmt) => {
    if (!rows || rows.length === 0) return;
    lines.push('', `${title} (${rows.length}):`);
    for (const r of rows.slice(0, maxRows)) lines.push(`  - ${fmt(r)}`);
    if (rows.length > maxRows) lines.push(`  ...and ${rows.length - maxRows} more`);
  };

  lines.push(`Fleet cross-sync ${report.dryRun ? 'preview (dry run, nothing changed)' : 'run'} at ${report.finishedAt || report.startedAt}`);
  lines.push('');
  lines.push(`Created in Snipe-IT:        ${c.created || 0}`);
  lines.push(`AUP dates filled:           ${c.aupFilled || 0}`);
  lines.push(`AUP dates corrected:        ${c.aupCorrected || 0}`);
  lines.push(`Google asset IDs written:   ${c.googleTagsWritten || 0} (${c.googleTagsOverwritten || 0} replaced an old value)`);
  lines.push(`Mosyle asset tags written:  ${c.mosyleTagsWritten || 0}`);
  lines.push(`Needs review:               ${c.needsReview || 0}`);
  lines.push(`Errors:                     ${c.errors || 0}`);

  const problems = (report.health || []).filter(h => h.level === 'error');
  if (problems.length) {
    lines.push('', 'PROBLEMS:');
    for (const h of problems) lines.push(`  ! ${h.message}`);
  }

  const reasons = Object.entries(report.skippedByReason || {});
  if (reasons.length) {
    lines.push('', 'Not created in Snipe-IT, by reason:');
    for (const [reason, n] of reasons.sort((a, b) => b[1] - a[1])) lines.push(`  ${String(n).padStart(5)}  ${REASONS[reason] || reason}`);
  }

  list('Created', report.created, r => `${r.serial}  ${r.assetTag || ''}  ${r.modelName || ''}  (${r.source}${r.aupSet ? `, AUP ${r.aupSet}` : ''})`);
  list('Needs review', report.needsReview, r => `${r.serial}  ${r.assetTag || ''}  ${REASONS[r.reason] || r.reason}${r.detail ? ` -- ${r.detail}` : ''}`);
  list('Skipped, needs a decision', (report.skipped || []).filter(s => ACTIONABLE_SKIPS.includes(s.reason)),
    r => `${r.serial}  ${r.deviceModel || ''}  ${REASONS[r.reason] || r.reason}${r.detail ? ` -- ${r.detail}` : ''}`);
  list('AUP changes', report.aupChanges, r => `${r.assetTag || r.serial}: ${r.from ? `"${r.from}" -> ` : ''}${r.to}${r.archived ? ' (archived)' : ''}`);
  list('Google asset IDs replaced', (report.googleTagWrites || []).filter(r => r.from), r => `${r.serial}: "${r.from}" -> ${r.to}`);
  list('Errors', (report.errors || []).map(e => ({ e })), r => r.e);

  lines.push('', 'Full report: ClassGuard -> Fleet -> Cross-Sync.');
  return lines.join('\n');
}

module.exports = {
  DEFAULT_SETTINGS, REASONS, MONTHS,
  normSerial, normModel, parseMonthYear, formatMonthYear, sameMonthYear, toDate,
  mdmEligibility, isSnipeArchived, groupBySerial, buildModelVotes, voteModel,
  findCustomField, aupFieldByModel, planCrossSync, describeCreate, retryDelayMs,
  formatReportText, ACTIONABLE_SKIPS,
};
