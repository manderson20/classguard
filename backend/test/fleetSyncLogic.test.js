// Unit tests for the fleet cross-sync planner (pure logic, no DB or APIs).
// Run: npm test (node --test). All data is synthetic.
const test   = require('node:test');
const assert = require('node:assert/strict');
const L      = require('../src/services/fleetSyncLogic');

const NOW = new Date('2026-12-01T12:00:00Z');
const daysAgo = n => new Date(NOW.getTime() - n * 86_400_000);

let seq = 0;
function google(serial, o = {}) {
  seq++;
  return {
    id: `g${seq}`, source: 'google_admin', external_id: `dev-${serial}`, serial_number: serial,
    device_name: o.annotatedAssetId || `dev-${serial}`, device_model: o.model ?? 'Chromebook 11-ae0 / Chromebook 11-ae1',
    os_type: 'ChromeOS', status: o.status ?? 'ACTIVE', last_seen: o.lastSeen === undefined ? daysAgo(3) : o.lastSeen,
    asset_tag: null, aup_date: o.aup ?? null, aup_source: o.aup ? (o.aupSource || 'google_admin') : null,
    raw_data: { annotatedAssetId: o.annotatedAssetId ?? null }, snipe_archived: false,
  };
}
function mosyle(serial, o = {}) {
  seq++;
  return {
    id: `m${seq}`, source: 'mosyle', external_id: serial, serial_number: serial,
    device_name: o.name ?? `iPad ${serial}`, device_model: o.model ?? 'iPad (9th generation)', os_type: 'iPadOS',
    status: o.status ?? null, last_seen: o.lastSeen === undefined ? null : o.lastSeen,
    asset_tag: o.dbTag ?? null, aup_date: null, aup_source: null,
    raw_data: { asset_tag: o.mosyleTag ?? null, date_last_beat: o.beat === undefined ? String(Math.floor(daysAgo(2).getTime() / 1000)) : o.beat },
    snipe_archived: false,
  };
}
function snipe(serial, o = {}) {
  seq++;
  const cf = o.noAupField ? {} : {
    'Google AUP End Date': { field: '_snipeit_google_aup_end_date_29', value: o.aupText ?? null, field_format: 'ANY' },
  };
  return {
    id: `s${seq}`, source: 'snipeit', external_id: String(o.id ?? 1000 + seq), serial_number: o.serialAs ?? serial,
    device_name: null, device_model: o.modelName ?? 'HP Chromebook x360 11 G1 EE', os_type: 'Chromebook',
    status: o.archived ? 'Archived' : 'Deployable', last_seen: null, asset_tag: o.tag ?? `500-${seq}`,
    aup_date: null, aup_source: null, snipe_archived: !!o.archived,
    raw_data: {
      model: { id: o.modelId ?? 77, name: o.modelName ?? 'HP Chromebook x360 11 G1 EE' },
      status_label: { status_meta: o.archived ? 'archived' : 'deployable' },
      custom_fields: cf,
    },
  };
}
const plan = (rows, settings = {}, opts = {}) => L.planCrossSync(rows, settings, { now: NOW, ...opts });

// ---------------------------------------------------------------------------
test('parseMonthYear reads the formats seen in the AUP field', () => {
  const cases = {
    'June 2029': [2029, 6], 'Jun 2029': [2029, 6], 'jun. 2029': [2029, 6], 'June 1, 2029': [2029, 6],
    'Sept 2027': [2027, 9], 'Sep 2027': [2027, 9], '2029-06-01': [2029, 6], '2029-06': [2029, 6],
    '6/2029': [2029, 6], '6/1/2029': [2029, 6], '2029-06-01T00:00:00.000Z': [2029, 6],
  };
  for (const [input, [year, month]] of Object.entries(cases)) {
    assert.deepEqual(L.parseMonthYear(input), { year, month }, input);
  }
  for (const bad of ['', null, 'N/A', 'Ju 2029', '13/2029', 'June', 'expired']) {
    assert.equal(L.parseMonthYear(bad), null, String(bad));
  }
  // pg returns DATE as a local-midnight Date
  assert.deepEqual(L.parseMonthYear(new Date(2029, 5, 1)), { year: 2029, month: 6 });
});

test('formatMonthYear and sameMonthYear compare by month and year only', () => {
  assert.equal(L.formatMonthYear('2025-06-17'), 'June 2025');
  assert.equal(L.formatMonthYear(new Date(2031, 0, 1)), 'January 2031');
  assert.ok(L.sameMonthYear('Jun 2025', '2025-06-30'));
  assert.ok(L.sameMonthYear('June 2025', 'June 2025'));
  assert.ok(!L.sameMonthYear('June 2025', '2025-07-01'));
  assert.ok(!L.sameMonthYear('garbage', '2025-06-01'));
});

test('toDate handles seconds, milliseconds, ISO strings and Dates', () => {
  assert.equal(L.toDate('1764590400').toISOString(), '2025-12-01T12:00:00.000Z');
  assert.equal(L.toDate(1764590400000).toISOString(), '2025-12-01T12:00:00.000Z');
  assert.equal(L.toDate('2025-12-01T12:00:00Z').toISOString(), '2025-12-01T12:00:00.000Z');
  assert.equal(L.toDate('0'), null);
  assert.equal(L.toDate(''), null);
  assert.equal(L.toDate('not a date'), null);
});

// ---------------------------------------------------------------------------
test('mdmEligibility: only ACTIVE/enrolled devices seen within the window', () => {
  const opts = { activeWindowDays: 60, now: NOW };
  assert.equal(L.mdmEligibility(google('A1'), opts).eligible, true);
  assert.equal(L.mdmEligibility(google('A2', { status: 'DISABLED' }), opts).reason, 'google_not_active');
  assert.equal(L.mdmEligibility(google('A3', { status: 'DEPROVISIONED' }), opts).reason, 'google_not_active');
  assert.equal(L.mdmEligibility(google('A4', { lastSeen: daysAgo(61) }), opts).reason, 'stale');
  assert.equal(L.mdmEligibility(google('A5', { lastSeen: daysAgo(59) }), opts).eligible, true);
  assert.equal(L.mdmEligibility(google('A6', { lastSeen: null }), opts).reason, 'no_checkin');
  assert.equal(L.mdmEligibility(mosyle('M1'), opts).eligible, true);
  assert.equal(L.mdmEligibility(mosyle('M2', { beat: null }), opts).reason, 'no_checkin');
  assert.equal(L.mdmEligibility(mosyle('M3', { status: 'Unenrolled' }), opts).reason, 'mosyle_not_enrolled');
  assert.equal(L.mdmEligibility(mosyle('M4', { beat: String(Math.floor(daysAgo(90).getTime() / 1000)) }), opts).reason, 'stale');
  // custom window
  assert.equal(L.mdmEligibility(google('A7', { lastSeen: daysAgo(20) }), { activeWindowDays: 14, now: NOW }).reason, 'stale');
});

// ---------------------------------------------------------------------------
test('archived Snipe-IT assets count as present: never re-created', () => {
  const p = plan([google('ARC1'), snipe('ARC1', { archived: true })]);
  assert.equal(p.creates.length, 0);
  assert.equal(p.stats.archivedInSnipe, 1);
  // recently active in Google -> flagged for a human
  assert.equal(p.needsReview.length, 1);
  assert.equal(p.needsReview[0].reason, 'archived_but_active');
});

test('archived asset with an inactive Google device is not flagged for review', () => {
  const p = plan([google('ARC2', { status: 'DEPROVISIONED' }), snipe('ARC2', { archived: true })]);
  assert.equal(p.needsReview.length, 0);
  assert.equal(p.creates.length, 0);
});

test('serial matching is case/whitespace-insensitive', () => {
  const p = plan([google('abc123 '), snipe('ABC123', { serialAs: ' ABC123' })]);
  assert.equal(p.creates.length, 0);
  assert.equal(p.stats.inSnipe, 1);
});

test('missing devices: only active + recent ones are created, the rest are reported', () => {
  const rows = [
    google('NEW1'),
    google('OLD1', { lastSeen: daysAgo(200) }),
    google('DIS1', { status: 'DISABLED' }),
    google('DEP1', { status: 'DEPROVISIONED' }),
  ];
  const p = plan(rows);
  assert.deepEqual(p.creates.map(c => c.serial), ['NEW1']);
  const reasons = Object.fromEntries(p.skipped.map(s => [s.serial, s.reason]));
  assert.deepEqual(reasons, { OLD1: 'stale', DIS1: 'google_not_active', DEP1: 'google_not_active' });
});

test('a device active in either MDM qualifies', () => {
  const p = plan([google('BOTH1', { status: 'DISABLED' }), mosyle('BOTH1')]);
  assert.equal(p.creates.length, 1);
  assert.equal(p.creates[0].source, 'mosyle');
});

test('duplicate serials in Snipe-IT are skipped and reported, nothing written', () => {
  const p = plan([
    google('DUP1', { annotatedAssetId: 'OLD-LABEL', aup: '2029-06-01' }),
    snipe('DUP1', { tag: '500-1' }), snipe('DUP1', { tag: '500-2', archived: true }),
  ]);
  assert.equal(p.creates.length, 0);
  assert.equal(p.googleTagWrites.length, 0);
  assert.equal(p.aupWrites.length, 0);
  assert.equal(p.skipped.length, 1);
  assert.equal(p.skipped[0].reason, 'duplicate_snipeit_serial');
  assert.match(p.skipped[0].detail, /500-1.*500-2/);
});

test('failed source refresh: nothing is created or written from that source', () => {
  const rows = [google('NEW2'), google('HAS1', { annotatedAssetId: 'X' }), snipe('HAS1', { tag: '500-9' })];
  const p = plan(rows, {}, { failedSources: ['google_admin'] });
  assert.equal(p.creates.length, 0);
  assert.equal(p.skipped[0].reason, 'source_sync_failed');
  assert.equal(p.googleTagWrites.length, 0);
});

test('auto-create off: reported, not created', () => {
  const p = plan([google('NEW3')], { autoCreate: false });
  assert.equal(p.creates.length, 0);
  assert.equal(p.skipped[0].reason, 'auto_create_disabled');
});

// ---------------------------------------------------------------------------
test('model vote: majority of existing assets with the same MDM model string', () => {
  const rows = [
    google('V1'), snipe('V1', { modelId: 77, modelName: 'HP Chromebook x360 11 G1 EE' }),
    google('V2'), snipe('V2', { modelId: 77, modelName: 'HP Chromebook x360 11 G1 EE' }),
    google('V3'), snipe('V3', { modelId: 12, modelName: 'Wrong Model' }),
    google('V4', { model: 'HP Chromebook 14-db0/HP Chromebook 14A G5' }), snipe('V4', { modelId: 31, modelName: 'HP Chromebook 14A G5' }),
    google('NEWV'),
    google('NEW14', { model: 'hp chromebook 14-db0/hp chromebook 14a g5 ' }),
    google('NEWX', { model: 'Some Brand New Model' }),
  ];
  const p = plan(rows);
  const byS = Object.fromEntries(p.creates.map(c => [c.serial, c.vote]));
  assert.deepEqual(byS.NEWV, { status: 'ok', modelId: 77, modelName: 'HP Chromebook x360 11 G1 EE', count: 2, total: 3 });
  assert.equal(byS.NEW14.modelId, 31);
  assert.deepEqual(byS.NEWX, { status: 'none' });
});

test('model vote: a tie is ambiguous, not a guess', () => {
  const rows = [
    google('T1', { model: 'Tied' }), snipe('T1', { modelId: 1, modelName: 'A' }),
    google('T2', { model: 'Tied' }), snipe('T2', { modelId: 2, modelName: 'B' }),
    google('TNEW', { model: 'Tied' }),
  ];
  const vote = plan(rows).creates[0].vote;
  assert.equal(vote.status, 'ambiguous');
  assert.equal(vote.candidates.length, 2);
});

test('model vote ignores serials with duplicate Snipe-IT assets', () => {
  const groups = L.groupBySerial([google('D1', { model: 'M' }), snipe('D1', { modelId: 5 }), snipe('D1', { modelId: 6 })]);
  assert.deepEqual(L.voteModel(L.buildModelVotes(groups), 'M'), { status: 'none' });
});

// ---------------------------------------------------------------------------
test('Google asset ID: Snipe-IT tag overwrites a different value, fills a blank, leaves a match', () => {
  const rows = [
    google('G1', { annotatedAssetId: 'ES-145S-CL-18' }), snipe('G1', { tag: '500-0001' }),
    google('G2', { annotatedAssetId: null }),            snipe('G2', { tag: '500-0002' }),
    google('G3', { annotatedAssetId: '500-0003' }),      snipe('G3', { tag: '500-0003' }),
    google('G4', { annotatedAssetId: 'OLD', status: 'DEPROVISIONED' }), snipe('G4', { tag: '500-0004', archived: true }),
  ];
  const p = plan(rows);
  const w = Object.fromEntries(p.googleTagWrites.map(x => [x.serial, x]));
  assert.deepEqual(Object.keys(w).sort(), ['G1', 'G2', 'G4']);
  assert.equal(w.G1.from, 'ES-145S-CL-18');
  assert.equal(w.G1.to, '500-0001');
  assert.equal(w.G2.from, null);
  assert.equal(w.G4.archived, true);
});

test('Google asset ID overwrite can be turned off (mismatch goes to review)', () => {
  const p = plan([google('G5', { annotatedAssetId: 'CART-1' }), snipe('G5', { tag: '500-5' })], { googleTagOverwrite: false });
  assert.equal(p.googleTagWrites.length, 0);
  assert.equal(p.needsReview[0].reason, 'google_tag_mismatch');
});

test('Mosyle tag: fill blank only; a different tag is reported', () => {
  const p = plan([
    mosyle('MO1'), snipe('MO1', { tag: '500-11' }),
    mosyle('MO2', { mosyleTag: '500-12' }), snipe('MO2', { tag: '500-12' }),
    mosyle('MO3', { mosyleTag: 'IPAD-CART-3' }), snipe('MO3', { tag: '500-13' }),
    mosyle('MO4', { dbTag: '500-14' }), snipe('MO4', { tag: '500-14' }), // pushed on an earlier run
  ]);
  assert.deepEqual(p.mosyleTagWrites.map(w => w.serial), ['MO1']);
  assert.equal(p.needsReview.length, 1);
  assert.equal(p.needsReview[0].reason, 'mosyle_tag_mismatch');
});

// ---------------------------------------------------------------------------
test('AUP: fills blanks, corrects mismatches, leaves equal month/year alone', () => {
  const rows = [
    google('AU1', { aup: '2029-06-01' }), snipe('AU1', { aupText: null }),
    google('AU2', { aup: '2029-06-01' }), snipe('AU2', { aupText: 'June 2028' }),
    google('AU3', { aup: '2025-06-01' }), snipe('AU3', { aupText: 'Jun 2025' }),
    google('AU4', { aup: '2030-06-01' }), snipe('AU4', { aupText: '  ' }),
  ];
  const p = plan(rows);
  const w = Object.fromEntries(p.aupWrites.map(x => [x.serial, x]));
  assert.deepEqual(Object.keys(w).sort(), ['AU1', 'AU2', 'AU4']);
  assert.equal(w.AU1.kind, 'fill');
  assert.equal(w.AU1.to, 'June 2029');
  assert.equal(w.AU1.dbColumn, '_snipeit_google_aup_end_date_29');
  assert.equal(w.AU2.kind, 'correct');
  assert.equal(w.AU2.from, 'June 2028');
  assert.equal(w.AU4.kind, 'fill');
});

test('AUP: applies to archived assets; skips assets without the field; only google_admin dates', () => {
  const rows = [
    google('AU5', { aup: '2029-06-01', status: 'DEPROVISIONED' }), snipe('AU5', { archived: true }),
    google('AU6', { aup: '2029-06-01' }), snipe('AU6', { noAupField: true }),
    google('AU7', { aup: '2029-06-01', aupSource: 'model_ref' }), snipe('AU7'),
    google('AU8'), snipe('AU8'),
  ];
  const p = plan(rows);
  assert.deepEqual(p.aupWrites.map(w => w.serial), ['AU5']);
  assert.equal(p.aupWrites[0].archived, true);
  assert.equal(p.stats.aupNoField, 1);
});

test('AUP: unreadable existing value is corrected and flagged', () => {
  const p = plan([google('AU9', { aup: '2029-06-01' }), snipe('AU9', { aupText: 'N/A' })]);
  assert.equal(p.aupWrites[0].kind, 'correct');
  assert.equal(p.needsReview[0].reason, 'aup_unreadable');
});

test('AUP: field found by configured name or DB column; writeback can be turned off', () => {
  const rows = [google('AU10', { aup: '2029-06-01' }), snipe('AU10')];
  assert.equal(plan(rows, { aupFieldName: '_snipeit_google_aup_end_date_29' }).aupWrites.length, 1);
  assert.equal(plan(rows, { aupFieldName: 'google aup end date' }).aupWrites.length, 1);
  assert.equal(plan(rows, { aupFieldName: 'Other Field' }).aupWrites.length, 0);
  assert.equal(plan(rows, { aupWriteback: false }).aupWrites.length, 0);
});

test('create carries the Google AUP and the AUP column for models whose fieldset has it', () => {
  const rows = [google('C1'), snipe('C1', { modelId: 77 }), google('CNEW', { aup: '2031-06-01' })];
  const c = plan(rows).creates[0];
  assert.equal(c.aup, 'June 2031');
  assert.equal(c.aupColumnByModel.get(77), '_snipeit_google_aup_end_date_29');
  assert.equal(c.name, null); // Google: no name (Snipe-IT falls back to the serial)
  assert.equal(c.googleRow.deviceId, 'dev-CNEW');
  const d = L.describeCreate(c);
  assert.equal(d.aupColumnByModel, undefined);
  assert.equal(d.googleRow, undefined);
});

test('Snipe-IT-only serials are ignored', () => {
  const p = plan([snipe('ONLY1'), snipe('ONLY2', { archived: true })]);
  assert.equal(p.stats.serials, 0);
  assert.equal(p.creates.length + p.skipped.length + p.needsReview.length, 0);
});

// ---------------------------------------------------------------------------
test('retryDelayMs honours Retry-After and backs off otherwise', () => {
  assert.equal(L.retryDelayMs(1, '30'), 30_000);
  assert.equal(L.retryDelayMs(1, '0'), 1000);
  assert.equal(L.retryDelayMs(1, 'Tue, 01 Dec 2026 12:00:10 GMT', Date.parse('2026-12-01T12:00:00Z')), 10_000);
  assert.equal(L.retryDelayMs(1), 2000);
  assert.equal(L.retryDelayMs(3), 8000);
  assert.equal(L.retryDelayMs(10), 60_000);
});

test('formatReportText summarises counts, problems and actionable skips', () => {
  const text = L.formatReportText({
    dryRun: false, startedAt: '2026-12-01T08:30:00Z', finishedAt: '2026-12-01T08:41:00Z',
    counts: { created: 1, aupFilled: 2, aupCorrected: 1, googleTagsWritten: 3, googleTagsOverwritten: 1, mosyleTagsWritten: 0, needsReview: 1, errors: 0 },
    health: [{ level: 'error', message: 'Google scope missing' }, { level: 'info', message: 'quiet' }],
    skippedByReason: { stale: 40, model_unresolved: 1 },
    created: [{ serial: 'S1', assetTag: '500-1', modelName: 'M', source: 'google_admin', aupSet: 'June 2031' }],
    needsReview: [{ serial: 'S2', assetTag: '500-2', reason: 'archived_but_active', detail: 'Google check-in 2026-11-30' }],
    skipped: [{ serial: 'S3', deviceModel: 'X', reason: 'model_unresolved' }, { serial: 'S4', reason: 'stale' }],
    aupChanges: [{ assetTag: '500-5', from: 'June 2028', to: 'June 2029' }],
    googleTagWrites: [{ serial: 'S6', from: 'CART-1', to: '500-6' }, { serial: 'S7', from: null, to: '500-7' }],
    errors: [],
  });
  assert.match(text, /Created in Snipe-IT:\s+1/);
  assert.match(text, /Google scope missing/);
  assert.doesNotMatch(text, /quiet/);
  assert.match(text, /40\s+No check-in within the active window/);
  assert.match(text, /S3.*No Snipe-IT model/);
  assert.doesNotMatch(text, /S4/);
  assert.match(text, /"CART-1" -> 500-6/);
  assert.doesNotMatch(text, /S7/);
});
