const cron   = require('node-cron');
const redis  = require('../redis');
const { query } = require('../db');
const { recordVisits, recordLookups } = require('./passiveMode');
const config = require('../config');
const { syncAll, reconcileRedis: reconcileBlocklistRedis } = require('./blocklistSync');
const { syncNetworkClientsToIpam } = require('./ipamSync');
const { syncAll: syncCategories, classifyRecentDomains, reconcileRedisCache: reconcileCategoryRedis } = require('./categoryImport');
const { rebuildCache: rebuildLocalDnsCache } = require('./localDnsCache');
const acmeTls   = require('./acmeTls');
const securityScan = require('./securityScan');
const filterBypassDetection = require('./filterBypassDetection');
const pingScan  = require('./pingScan');
const dhcpDnsAutoRegister = require('./dhcpDnsAutoRegister');
const dhcpKeaSync   = require('./dhcpKeaSync');
const dhcpKeaSyncV6 = require('./dhcpKeaSyncV6');
const metricsHistory  = require('./metricsHistory');
const scheduledBackup = require('./scheduledBackup');
const dhcpLeaseIpamSync = require('./dhcpLeaseIpamSync');
const integrationDeviceIpamSync = require('./integrationDeviceIpamSync');
const radiusSync = require('./radiusSync');
const ntp = require('./ntp');
const internetHealth = require('./internetHealth');
const teacherUtilization = require('./teacherUtilization');
const { invalidatePolicy, invalidatePoliciesForClass } = require('./policyResolver');
const events = require('../events');
const { syncController } = require('../routes/network');
const { pool } = require('../db');
const { syncAppleOsVersions } = require('./appleOsSync');
const fleetSync = require('./fleetSync');
const aiChats = require('./aiChats');
const macLocation = require('./macLocation');
const macControl = require('./macControl');
const { adopt, endForClass } = require('./classpulseClass');
const { endOverdue } = require('./classpulseRun');
const { keepEnded } = require('./classpulseTaught');
const lessonFiles = require('./lessonFiles');
const staffCodes = require('./staffCodes');
const lockHistory = require('./lockHistory');
const schoolTime = require('./schoolTime');
const { findPrimary } = require('./primaryNode');
const { CLASS_SCHEDULES } = require('./classSchedule');

// ---------------------------------------------------------------------------
// DNS log drain  — every 30 seconds
// Reads entries from the Redis stream 'classguard:dns-log' written by the
// DNS engine and bulk-inserts them into the dns_logs PostgreSQL table.
// ---------------------------------------------------------------------------

const DNS_STREAM  = 'classguard:dns-log';
const CURSOR_KEY  = 'classguard:dns-log:cursor';
// Read up to 50k entries per cycle. At 100 q/s average and 5s interval that's
// 500 entries; 50k handles bursts of up to ~10,000 q/s without backpressure.
const DRAIN_BATCH = 50_000;

function parseStreamEntry(fields) {
  const obj = {};
  for (let i = 0; i < fields.length; i += 2) {
    obj[fields[i]] = fields[i + 1];
  }
  return obj;
}

// Use unnest() arrays — single round-trip regardless of row count, and
// avoids the 65535-parameter limit of $1..$N style inserts. Shared by the
// local drain below and routes/dns.js's /internal/dns-logs/bulk, which a
// standby node forwards into when its own Postgres is a read-only replica.
async function insertDnsLogBatch(records) {
  await insertDnsLogRows(records);
  await recordLookups(records);
}

async function insertDnsLogRows(records) {
  if (records.length === 0) return;

  const userIds          = records.map(r => r.studentId        || null);
  const deviceIds        = records.map(r => r.deviceId         || null);
  const lessonSessionIds = records.map(r => r.lessonSessionId  || null);
  const domains          = records.map(r => r.domain           || '');
  const actions          = records.map(r => r.action           || 'allowed');
  const blockReasons     = records.map(r => r.blockReason      || null);
  const sourceIps        = records.map(r => r.sourceIp          || null);
  // '' (not yet evaluated, e.g. blocked/local queries never reach the
  // cache) must stay NULL, not false -- "wasn't a cache hit" and "this
  // query never checked the cache at all" are different facts.
  const cacheHits        = records.map(r => r.cacheHit === '' || r.cacheHit == null ? null : r.cacheHit === 'true');
  const queriedAts       = records.map(r =>
    r.timestamp ? new Date(parseInt(r.timestamp, 10)) : new Date()
  );
  const dryRuns          = records.map(r => r.dryRun === 'true');

  try {
    await query(
      `INSERT INTO dns_logs (user_id, device_id, lesson_session_id, domain, action, block_reason, source_ip, cache_hit, queried_at, dry_run)
       SELECT * FROM unnest(
         $1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::inet[], $8::boolean[], $9::timestamptz[], $10::boolean[]
       )
       ON CONFLICT DO NOTHING`,
      [userIds, deviceIds, lessonSessionIds, domains, actions, blockReasons, sourceIps, cacheHits, queriedAts, dryRuns]
    );
  } catch (err) {
    // unnest() inserts the whole batch as one statement — one malformed
    // record (bad UUID, invalid inet, etc.) fails ALL of them, and since
    // drainDnsLog only advances its cursor after this resolves, the exact
    // same batch would otherwise retry forever and block every record
    // behind it indefinitely. Bisect to single-record inserts so every
    // good record still lands; only the actually-malformed one(s) get
    // dropped (logged, not retried again — see the base case below).
    if (records.length === 1) {
      console.error('[scheduler] dropping malformed dns_logs record:', JSON.stringify(records[0]), '—', err.message);
      return;
    }
    console.error('[scheduler] bulk dns_logs insert failed, falling back to one-at-a-time');
    for (const r of records) {
      await insertDnsLogRows([r]);
    }
  }
}

// Lazily mirrors this node's own INTERNAL_SECRET into the (replicated)
// settings table — only ever called on the primary, since that's the only
// node that can write. A standby reads this same row back from its local
// read-only replica to authenticate calls it forwards to the primary,
// with zero manual credential-sharing step between the two servers.
let secretSeeded = false;
async function ensureInternalSecretSeeded() {
  if (secretSeeded || config.node.role !== 'primary') return;
  await query(
    `INSERT INTO settings (key, value) VALUES ('internal_secret', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [process.env.INTERNAL_SECRET || '']
  ).catch(() => {});
  secretSeeded = true;
}

// On a standby, this node's own local Postgres is a read-only streaming
// replica — writing dns_logs here would fail every time. Forward the batch
// to whichever node the (replicated) `nodes` table says is currently
// primary instead, so query history from a standby that's actively serving
// DNS still lands in one shared table rather than being silently dropped.
async function insertOrForwardDnsLogs(records) {
  await ensureInternalSecretSeeded();

  const { rows: [{ in_recovery }] } = await query('SELECT pg_is_in_recovery() AS in_recovery');
  if (!in_recovery) {
    return insertDnsLogBatch(records);
  }

  const primary = await findPrimary();
  if (!primary) throw new Error('cannot forward dns logs to primary — not found in replicated data yet');
  await primary.request({ method: 'post', path: '/api/v1/dns/internal/dns-logs/bulk', data: { records }, timeout: 8000 });
}

async function drainDnsLog() {
  let cursor = (await redis.get(CURSOR_KEY)) || '0';
  let total  = 0;

  // Drain loop — keep reading until the stream is empty so we don't fall behind
  while (true) {
    const result = await redis.xread('COUNT', DRAIN_BATCH, 'STREAMS', DNS_STREAM, cursor);
    if (!result || result.length === 0) break;

    const [, entries] = result[0];
    if (!entries || entries.length === 0) break;

    const records = entries.map(([id, fields]) => ({ id, ...parseStreamEntry(fields) }));

    await insertOrForwardDnsLogs(records);

    cursor = entries[entries.length - 1][0];
    total += entries.length;

    // Trim already-consumed entries from the stream
    await redis.xtrim(DNS_STREAM, 'MINID', cursor).catch(() => {});

    if (entries.length < DRAIN_BATCH) break; // caught up
  }

  if (total > 0) {
    await redis.set(CURSOR_KEY, cursor);
  }
}

// ---------------------------------------------------------------------------
// Browser history drain — every 5 seconds
// Reads tab-navigation events from the Redis stream 'classguard:tab-events'
// (written by routes/extension.js's /tab-event, which also still emits the
// existing live-teacher-view socket event) and bulk-inserts them into
// browser_history. That stream already existed for the live view but was
// never drained anywhere durable — capped at ~50k entries, oldest dropped.
// Mirrors the DNS log drain above exactly, including the HA forward-to-
// primary behavior on a standby node.
// ---------------------------------------------------------------------------

const TAB_STREAM        = 'classguard:tab-events';
const TAB_CURSOR_KEY     = 'classguard:tab-events:cursor';
const TAB_DRAIN_BATCH    = 10_000;

async function insertBrowserHistoryBatch(records) {
  // An 'attempt' is only for passive mode's results: the page may never open.
  await insertBrowserHistoryRows(records.filter(r => r.event !== 'attempt'));
  await recordVisits(records);
}

async function insertBrowserHistoryRows(records) {
  if (records.length === 0) return;

  const userIds          = records.map(r => r.student_id        || null);
  const deviceIds        = records.map(r => r.device_id         || null);
  const lessonSessionIds = records.map(r => r.lesson_session_id || null);
  const urls             = records.map(r => r.url               || '');
  const titles           = records.map(r => r.title             || null);
  const actions          = records.map(r => r.action            || null);
  const blockReasons     = records.map(r => r.block_reason      || null);
  const isDirectIps      = records.map(r => r.is_direct_ip === '1' || r.is_direct_ip === true);
  const closed           = records.map(r => r.event === 'closed');
  const visitedAts       = records.map(r =>
    r.ts ? new Date(parseInt(r.ts, 10)) : new Date()
  );

  try {
    await query(
      `INSERT INTO browser_history (user_id, device_id, lesson_session_id, url, title, action, block_reason, is_direct_ip, closed, visited_at)
       SELECT * FROM unnest(
         $1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::text[], $8::boolean[], $9::boolean[], $10::timestamptz[]
       )
       ON CONFLICT DO NOTHING`,
      [userIds, deviceIds, lessonSessionIds, urls, titles, actions, blockReasons, isDirectIps, closed, visitedAts]
    );
  } catch (err) {
    // Same reasoning as insertDnsLogBatch above: one malformed record fails
    // the whole unnest() batch, and drainTabEvents only advances its cursor
    // after this resolves — without this fallback, that one record blocks
    // every browser_history event behind it forever.
    if (records.length === 1) {
      console.error('[scheduler] dropping malformed browser_history record:', JSON.stringify(records[0]), '—', err.message);
      return;
    }
    console.error('[scheduler] bulk browser_history insert failed, falling back to one-at-a-time');
    for (const r of records) {
      await insertBrowserHistoryRows([r]);
    }
  }
}

async function insertOrForwardBrowserHistory(records) {
  await ensureInternalSecretSeeded();

  const { rows: [{ in_recovery }] } = await query('SELECT pg_is_in_recovery() AS in_recovery');
  if (!in_recovery) {
    return insertBrowserHistoryBatch(records);
  }

  const primary = await findPrimary();
  if (!primary) throw new Error('cannot forward browser history to primary — not found in replicated data yet');
  await primary.request({ method: 'post', path: '/api/v1/extension/internal/tab-events/bulk', data: { records }, timeout: 8000 });
}

async function drainTabEvents() {
  let cursor = (await redis.get(TAB_CURSOR_KEY)) || '0';
  let total  = 0;

  while (true) {
    const result = await redis.xread('COUNT', TAB_DRAIN_BATCH, 'STREAMS', TAB_STREAM, cursor);
    if (!result || result.length === 0) break;

    const [, entries] = result[0];
    if (!entries || entries.length === 0) break;

    const records = entries.map(([id, fields]) => ({ id, ...parseStreamEntry(fields) }));

    await insertOrForwardBrowserHistory(records);

    cursor = entries[entries.length - 1][0];
    total += entries.length;

    await redis.xtrim(TAB_STREAM, 'MINID', cursor).catch(() => {});

    if (entries.length < TAB_DRAIN_BATCH) break;
  }

  if (total > 0) {
    await redis.set(TAB_CURSOR_KEY, cursor);
  }
}

// ---------------------------------------------------------------------------
// Penalty box expiry  — every 5 minutes
// Releases records whose expires_at has passed and invalidates policy cache.
// ---------------------------------------------------------------------------

async function expirePenaltyBox() {
  const { rows } = await query(`
    UPDATE penalty_box
    SET    released_at = NOW()
    WHERE  released_at IS NULL
      AND  expires_at  IS NOT NULL
      AND  expires_at  < NOW()
    RETURNING student_id
  `);

  if (rows.length === 0) return;

  for (const { student_id } of rows) {
    await invalidatePolicy(student_id);
    events.emit('policy:updated', { studentId: student_id });
  }

  console.log(`[scheduler] released ${rows.length} expired penalty box record(s)`);
}

async function expireLockdownSessions() {
  const { rows } = await query(`
    UPDATE lockdown_sessions
    SET    status = 'expired', ended_at = NOW()
    WHERE  status  = 'active'
      AND  ends_at IS NOT NULL
      AND  ends_at < NOW()
    RETURNING student_id
  `);

  if (rows.length === 0) return;

  for (const { student_id } of rows) {
    await invalidatePolicy(student_id);
    events.emit('policy:updated', { studentId: student_id });
  }

  console.log(`[scheduler] expired ${rows.length} lockdown test session(s)`);
}

// ---------------------------------------------------------------------------
// Bell-schedule auto-start — per-minute boundary check, same idiom as
// expireLockdownSessions above: query rows whose time window just started,
// act idempotently. Opt-in per class (classes.auto_start_lessons, migration
// 092) rather than a district-wide setting.
//
// Schedule resolution mirrors teacherUtilization.js's student_schedule CTE
// (OU-prefix or grade_level match, falling back to the default schedule) --
// each enrolled student can in principle resolve to a different schedule,
// so this checks whether ANY of a class's students have a matching period
// starting right now, not just one canonical schedule per class.
//
// The "manual start always wins" requirement is enforced two ways: this
// query only fires for a class with no already-active session (so a
// teacher who started early, e.g. for a schedule-change day, is never
// double-started), and POST /classes/:id/lessons (a real manual start)
// always closes any existing active session first — including one this
// cron created — before opening its own, so a manual start immediately
// afterward still takes over cleanly.
// ---------------------------------------------------------------------------
async function autoStartLessons(at = new Date()) {
  const zone = await schoolTime.getTimeZone();
  const now  = schoolTime.clock(at, zone);
  const { rows } = await query(`
    ${CLASS_SCHEDULES}
    SELECT cs.class_id, cs.teacher_id, MAX(bsp.end_time) AS end_time,
           MIN(bsp.start_time) AS start_time
    FROM class_schedules cs
    JOIN bell_schedule_periods bsp
      ON bsp.schedule_id = cs.schedule_id AND bsp.period_label = cs.period
    WHERE cs.is_active AND cs.archived_at IS NULL AND cs.teacher_id IS NOT NULL AND cs.auto_start_lessons
      AND bsp.start_time = $1::time
      AND $2::int = ANY(bsp.days_of_week)
      AND NOT EXISTS (
        SELECT 1 FROM lesson_sessions ls WHERE ls.class_id = cs.class_id AND ls.is_active = true
      )
    GROUP BY cs.class_id, cs.teacher_id
  `, [now.time, now.day]);

  if (rows.length === 0) return;

  // Auto-started sessions are Monitor only (students keep their normal
  // filtering — a Focus session with no sites would block everything until
  // the teacher noticed) and end by themselves at the period's end time,
  // via endScheduledLessons() below. A period whose end isn't after its
  // start (bad data, or one crossing midnight) gets no automatic end.
  for (const { class_id, teacher_id, start_time, end_time } of rows) {
    try {
      const { rows: [lesson] } = await query(
        `INSERT INTO lesson_sessions (class_id, teacher_id, name, is_active, auto_started, restriction_mode, ends_at)
         VALUES ($1, $2, 'Auto-started (bell schedule)', true, true, 'monitor',
                 CASE WHEN $3::time > $4::time THEN ($5::date + $3::time) AT TIME ZONE $6 END) RETURNING id`,
        [class_id, teacher_id, end_time, start_time, now.date, zone]
      );
      await adopt(class_id, lesson.id);
      const studentIds = await invalidatePoliciesForClass(class_id);
      for (const sid of studentIds) events.emit('policy:updated', { studentId: sid });
    } catch (err) {
      console.error(`[scheduler] auto-start-lessons error for class ${class_id}:`, err.message);
    }
  }

  console.log(`[scheduler] auto-started ${rows.length} lesson session(s) from bell schedule`);
}

// Ends class sessions whose ends_at has passed (the bell, or the time a
// teacher chose), exactly like End Class: the class's policy override lifts
// and any screens the teacher locked are unlocked.
async function endScheduledLessons() {
  const { rows } = await query(`
    UPDATE lesson_sessions
    SET    is_active = false, ended_at = NOW()
    WHERE  is_active = true
      AND  ends_at IS NOT NULL
      AND  ends_at <= NOW()
    RETURNING class_id
  `);
  if (rows.length === 0) return;

  for (const { class_id } of rows) {
    const studentIds = await invalidatePoliciesForClass(class_id);
    for (const sid of studentIds) {
      events.emit('policy:updated', { studentId: sid });
      events.emit('teacher:unlock_request', { studentId: sid, how: 'class_ended' });
    }
    await macControl.unblockApps({ classId: class_id });
    await endForClass(class_id, { classOver: true });
  }
  console.log(`[scheduler] ended ${rows.length} class session(s) at their scheduled end`);
}

// ---------------------------------------------------------------------------
// Nightly fleet cross-sync (services/fleetSync.js): refreshes Google Admin
// devices, Mosyle and Snipe-IT (live + archived), then creates in-use devices
// missing from Snipe-IT, writes asset tags back to Google/Mosyle and AUP dates
// into Snipe-IT. Each source is optional; a failed refresh only stops changes
// based on that source. The run's report is on Fleet -> Cross-Sync and is
// emailed to superadmins when it changed something, failed, or found
// something new needing review. Monthly digest on the 1st.
// ---------------------------------------------------------------------------
async function runFleetNightlySync() {
  console.log('[fleet-nightly] starting nightly fleet cross-sync');
  const result = await fleetSync.runFullSync({ trigger: 'nightly' });

  try {
    const sent = await fleetSync.alertAfterRun(result);
    console.log(`[fleet-nightly] report email: ${sent.sent ? 'sent' : `not sent (${sent.reason || 'unknown'})`}`);
  } catch (err) {
    console.error('[fleet-nightly] report email error:', err.message);
  }

  if (schoolTime.clock().date.endsWith('-01')) {
    try {
      const sent = await fleetSync.sendMonthlyDigest();
      console.log(`[fleet-nightly] monthly digest: ${sent.sent ? 'sent' : `not sent (${sent.reason || 'unknown'})`}`);
    } catch (err) {
      console.error('[fleet-nightly] monthly digest error:', err.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Start all scheduled jobs
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Jobs that run at a time of day, on the school's clock (services/schoolTime.js).
// node-cron keeps the zone a job was created with, so these are checked every
// minute instead: a new time zone counts right away, and a night when 02:30 is
// skipped for daylight saving still runs them.
// ---------------------------------------------------------------------------
const nightlyJobs = [];
let lastTick = null;

// time is 'HH:MM', or a function of the zone that returns it. day: 0 = Sunday.
function nightly(time, options, run) {
  if (typeof options === 'function') [run, options] = [options, {}];
  nightlyJobs.push({ time, day: options.day, run });
}

async function runNightlyJobs(now = new Date()) {
  const zone = await schoolTime.getTimeZone(); // first: a minute the database misses is caught up
  const before = lastTick || new Date(now.getTime() - 60_000);
  lastTick = now;
  const today = schoolTime.clock(now, zone);
  for (const job of nightlyJobs) {
    const time = typeof job.time === 'function' ? job.time(zone) : job.time;
    if (job.day !== undefined && job.day !== today.day) continue;
    if (job.lastRun === today.date || !schoolTime.reached(time, before, now, zone)) continue;
    job.lastRun = today.date;
    job.run();
  }
}

function blocklistNightly(run) {
  if (config.blocklist.syncCron) cron.schedule(config.blocklist.syncCron, run);
  else nightly('02:00', run);
}

function startScheduler() {
  cron.schedule('* * * * *', () => {
    runNightlyJobs().catch(err => console.error('[scheduler] nightly jobs error:', err.message));
  });

  // Every server, because each one serves the website with its own copy.
  cron.schedule('* * * * *', () => acmeTls.syncCertFromDb());

  // DNS log drain runs on every node regardless of RUN_CRON_JOBS — a standby
  // actively serving DNS still has its own Redis stream of queries it
  // personally resolved, and those need draining (and, on a standby, forwarding
  // to the primary — see insertOrForwardDnsLogs) or they're silently lost.
  // Harmless no-op on a node that isn't serving DNS; the stream is just empty.
  cron.schedule('*/5 * * * * *', () => {
    drainDnsLog().catch(err => console.error('[scheduler] dns-log drain error:', err.message));
  });

  // Same reasoning as the DNS drain above — runs on every node regardless of
  // RUN_CRON_JOBS, since any node's API could have received extension
  // /tab-event calls into its own local Redis stream.
  cron.schedule('*/5 * * * * *', () => {
    drainTabEvents().catch(err => console.error('[scheduler] tab-events drain error:', err.message));
  });

  // Wi-Fi sign-ins — every node, for the same reason: access points may ask
  // any server.
  cron.schedule('*/5 * * * * *', () => {
    require('./radiusRecords').sendQueued().catch(err => console.error('[scheduler] radius records error:', err.message));
  });

  // DHCP — every node, because a standby takes over from the primary. Sends Kea
  // its subnets when they changed or when it restarted and forgot them.
  let dhcpError = null;
  cron.schedule('*/5 * * * * *', async () => {
    try {
      const { restarted } = await dhcpKeaSync.run();
      if (restarted) console.log('[scheduler] DHCP server had restarted, sent its subnets again');
      dhcpError = null;
    } catch (err) {
      // Once per problem, and not for a Kea that is still starting.
      if (dhcpError !== null && dhcpError !== err.message) console.error('[scheduler] DHCP server:', err.message);
      dhcpError = err.message;
    }
  });

  // Gives the other servers the Google LDAP certificate if it is only in files
  // here. Does nothing on a standby, whose database is read-only.
  const shareLdapCert = () => require('./radiusLdap').shareClientCert().catch((err) => {
    if (err.code !== '25006') console.error('[scheduler] Google LDAP certificate error:', err.message);
  });
  shareLdapCert();
  cron.schedule('*/5 * * * *', shareLdapCert);

  // Passive mode — every node, for the same reason: see
  // services/dryRun.js. Also right away, so a restart with an empty Redis
  // doesn't start blocking while passive mode is on.
  const syncPassiveMode = () => require('./dryRun').syncState().catch(err => console.error('[scheduler] passive mode sync error:', err.message));
  syncPassiveMode();
  cron.schedule('*/15 * * * * *', syncPassiveMode);

  // Pictures of screenshots this server doesn't have — every node, each from
  // another one. See services/screenshotCopies.js.
  cron.schedule('* * * * *', () => {
    require('./screenshotCopies').copyMissing().catch(err => console.error('[scheduler] screenshot copies error:', err.message));
  });

  // Slide pictures and videos of ClassPulse lessons — every node: what it doesn't
  // have yet, and what no lesson uses any more.
  cron.schedule('* * * * *', () => {
    lessonFiles.copyMissing().catch(err => console.error('[scheduler] lesson files error:', err.message));
  });
  cron.schedule('40 3 * * *', () => {
    lessonFiles.sweep().catch(err => console.error('[scheduler] lesson file clean-up error:', err.message));
  });

  // Chat files the school no longer keeps — every node, each its own files.
  cron.schedule('50 4 * * *', () => {
    require('./evidenceRetention').removeChatFiles().catch(err => console.error('[scheduler] chat file clean-up error:', err.message));
  });

  // DNS filtering caches — every node, regardless of RUN_CRON_JOBS. Each
  // node's DNS engine reads its OWN local Redis, but the jobs that fill it
  // (category import, blocklist sync, local-record edits) only run on the
  // RUN_CRON_JOBS node. A standby's Redis therefore never had the category
  // map or local zones: its DNS answered every query unfiltered and sent
  // ClassGuard-hosted names to public upstream. Reconcile each from this
  // node's own (replicated) Postgres — shortly after boot, then periodically.
  let dnsCacheReconcileRunning = false;
  const reconcileDnsCaches = async () => {
    if (dnsCacheReconcileRunning) return;
    dnsCacheReconcileRunning = true;
    try {
      await rebuildLocalDnsCache().catch(err => console.error('[scheduler] local-dns cache reconcile error:', err.message));
      await reconcileCategoryRedis().catch(err => console.error('[scheduler] category cache reconcile error:', err.message));
      await reconcileBlocklistRedis().catch(err => console.error('[scheduler] blocklist reconcile error:', err.message));
    } finally {
      dnsCacheReconcileRunning = false;
    }
  };
  setTimeout(reconcileDnsCaches, 30_000);
  cron.schedule('*/10 * * * *', reconcileDnsCaches);

  if (!config.node.runCronJobs) {
    // The RUN_CRON_JOBS node's scheduled blocklist sync (below) only refreshes
    // its own Redis — refresh this node's copy on the same schedule.
    blocklistNightly(() => {
      syncAll({ recordStats: false }).catch(err => console.error('[scheduler] blocklist sync error:', err.message));
    });
    console.log('[scheduler] other cron jobs disabled on this node (RUN_CRON_JOBS=false)');
    return;
  }

  console.log('[scheduler] starting background jobs');

  // Stored passwords and keys — every minute, so a new one is soon scrambled
  const scramble = () => require('./storedSecrets').sweep().catch(err => console.error('[scheduler] stored passwords error:', err.message));
  setTimeout(scramble, 20_000);
  cron.schedule('* * * * *', scramble);

  // Penalty box expiry — every 5 minutes
  cron.schedule('*/5 * * * *', () => {
    expirePenaltyBox().catch(err => console.error('[scheduler] penalty-box expiry error:', err.message));
  });

  // Lockdown test session expiry — every minute, so a timed test actually
  // releases close to on time rather than lagging behind by minutes.
  cron.schedule('*/1 * * * *', () => {
    expireLockdownSessions().catch(err => console.error('[scheduler] lockdown expiry error:', err.message));
  });

  // Bell-schedule auto-start — every minute, so a class's lesson starts
  // close to the actual period start time rather than lagging behind.
  cron.schedule('*/1 * * * *', () => {
    autoStartLessons().catch(err => console.error('[scheduler] auto-start-lessons error:', err.message));
  });

  // Scheduled class-session end (auto-started sessions end with their
  // period) — every minute, same cadence as the start.
  cron.schedule('*/1 * * * *', () => {
    endScheduledLessons().catch(err => console.error('[scheduler] end-scheduled-lessons error:', err.message));
  });

  // New unblock and Penalty Box requests by email — every minute, collected while many come in
  cron.schedule('*/1 * * * *', () => {
    require('./unblockNotices').emailNew().catch(err => console.error('[scheduler] unblock-notices error:', err.message));
    require('./penaltyRequests').emailNew().catch(err => console.error('[scheduler] penalty-requests error:', err.message));
  });

  // Possible self-harm nobody has started on — every minute, and a reminder each morning
  cron.schedule('*/1 * * * *', () => {
    require('./concernFollowUp').sendDue().catch(err => console.error('[scheduler] follow-up emails error:', err.message));
  });
  nightly('07:30', () => {
    require('./concernFollowUp').remindReview().catch(err => console.error('[scheduler] review reminder error:', err.message));
  });

  // Safety alerts nobody at the school has started on — every minute
  cron.schedule('*/1 * * * *', () => {
    require('./safetyRecipients').sendWaiting().catch(err => console.error('[scheduler] safety-alert error:', err.message));
  });

  // Blocklist sync — 2am daily, unless BLOCKLIST_SYNC_CRON says otherwise
  blocklistNightly(() => {
    console.log('[scheduler] starting scheduled blocklist sync');
    syncAll().catch(err => console.error('[scheduler] blocklist sync error:', err.message));
  });

  // School memberships — nightly safety net; syncs and school edits already
  // recompute on the spot.
  nightly('03:20', () => {
    require('./schools').recompute().catch(err => console.error('[scheduler] schools recompute error:', err.message));
  });

  // Google users and groups, then class rosters — nightly 1am, done before the
  // 2:30 device sync matches devices to people.
  nightly('01:00', () => {
    require('./rosterSync').runNightly().catch(err => console.error('[scheduler] roster sync error:', err.message));
  });

  // Network controller → IPAM sync — every 15 minutes
  cron.schedule('*/15 * * * *', () => {
    syncNetworkClientsToIpam().catch(err => console.error('[scheduler] ipam-sync error:', err.message));
  });

  // Mosyle/Google MDM device → IPAM sync — every 15 minutes; only links a
  // device when one of its known IPs matches a documented on-prem subnet
  // (offsite devices on home networks are correctly skipped, not errored).
  cron.schedule('*/15 * * * *', () => {
    integrationDeviceIpamSync.run().catch(err => console.error('[scheduler] integration-device-ipam-sync error:', err.message));
  });

  // Fleet nightly sync — 2:30am: refresh Google devices, Mosyle and Snipe-IT,
  // then cross-sync (see runFleetNightlySync above).
  nightly('02:30', () => {
    runFleetNightlySync().catch(err => console.error('[scheduler] fleet-nightly error:', err.message));
  });

  // Apple OS version sync — daily 3am, pulls latest iOS/iPadOS/macOS from SOFA feed
  nightly('03:00', () => {
    syncAppleOsVersions().catch(err => console.error('[scheduler] apple-os-sync error:', err.message));
  });

  // Category list sync — weekly Sunday 3am
  nightly('03:00', { day: 0 }, () => {
    console.log('[scheduler] starting weekly category list sync');
    syncCategories().catch(err => console.error('[scheduler] category sync error:', err.message));
  });

  // A list that failed is tried again every night instead of a week later
  nightly('03:10', () => {
    syncCategories({ failedOnly: true }).catch(err => console.error('[scheduler] category retry error:', err.message));
  });

  // Keyword classifier — daily 4am, processes uncategorized domains from DNS logs
  nightly('04:00', () => {
    classifyRecentDomains(1000).catch(err => console.error('[scheduler] keyword classifier error:', err.message));
    require('./siteReview').removeOldClear().catch(err => console.error('[scheduler] site check cleanup error:', err.message));
  });

  // Teacher period-utilization reconciliation — daily 4:30am, rolling 7-day
  // lookback so a late-closing screen_time_intervals row (device asleep,
  // reports back hours later) still lands in the right day's numbers.
  nightly('04:30', () => {
    teacherUtilization.runNightly().catch(err => console.error('[scheduler] teacher-utilization error:', err.message));
  });

  // TLS certificate renewal check — daily 5am, renews within 30 days of expiry
  nightly('05:00', () => {
    acmeTls.renewIfNeeded().catch(err => console.error('[scheduler] TLS renewal error:', err.message));
  });

  // Dependency vulnerability scan — daily 5:30am (npm audit + CISA KEV
  // cross-reference, see services/securityScan.js)
  nightly('05:30', () => {
    securityScan.runScan().catch(err => console.error('[scheduler] security scan error:', err.message));
  });

  // Filter bypass detection — every 15 minutes, see services/filterBypassDetection.js
  cron.schedule('*/15 * * * *', () => {
    filterBypassDetection.runDetection().catch(err => console.error('[scheduler] filter-bypass detection error:', err.message));
  });

  // Presence (ping) scan — every 10 minutes, subnets with scan_enabled=true
  cron.schedule('*/10 * * * *', () => {
    pingScan.scanAllSubnets().catch(err => console.error('[scheduler] ping-scan error:', err.message));
  });

  // DHCP lease → DNS auto-registration — every 5 minutes; no-op unless
  // explicitly enabled in Settings (dns.dhcp_auto_register)
  cron.schedule('*/5 * * * *', () => {
    dhcpDnsAutoRegister.run().catch(err => console.error('[scheduler] dhcp-dns-autoregister error:', err.message));
  });

  // DHCPv6 runs on the primary only. Kea forgets its subnets when it restarts.
  cron.schedule('*/10 * * * *', () => {
    dhcpKeaSyncV6.run().catch(err => console.error('[scheduler] dhcp-kea-sync-v6 error:', err.message));
  });
  cron.schedule('*/5 * * * * *', async () => {
    if (config.node.role !== 'primary') return;
    try {
      if (await dhcpKeaSyncV6.restoreIfEmpty()) console.log('[scheduler] DHCPv6 server had restarted, sent its subnets again');
    } catch { /* Kea is still starting; the 10-minute sync reports real errors */ }
  });

  // DHCP active lease -> IPAM address status sync — every 2 minutes, so
  // IPAM reflects who currently holds a dynamically-leased IP.
  cron.schedule('*/2 * * * *', () => {
    dhcpLeaseIpamSync.run().catch(err => console.error('[scheduler] dhcp-lease-ipam-sync error:', err.message));
  });

  // Network controller client/AP sync — every 15 minutes. This was previously
  // ONLY triggered by an admin clicking "Sync"/"Sync All" in the UI - nothing
  // scheduled ever refreshed network_clients itself, so both this and the two
  // jobs below that read from it (RADIUS device promotion, IPAM) were quietly
  // working off however-stale that last manual click left things.
  cron.schedule('*/15 * * * *', async () => {
    try {
      const { rows } = await pool.query('SELECT id FROM network_controllers WHERE is_active = true');
      for (const { id } of rows) {
        await syncController(id).catch(err => console.error(`[scheduler] network-controller-sync ${id} error:`, err.message));
      }
    } catch (err) {
      console.error('[scheduler] network-controller-sync error:', err.message);
    }
  });

  // RADIUS device/NAS auto-provisioning — every 30 minutes. Pulls endpoint
  // MACs from Mosyle/Snipe-IT/Google Admin (auto-approved by default) and
  // AP/switch/gateway infrastructure from network controllers (auto-added
  // as NAS clients) so 802.1X access doesn't require manual entry per device.
  cron.schedule('*/30 * * * *', () => {
    radiusSync.syncAllSources().catch(err => console.error('[scheduler] radius-sync error:', err.message));
  });

  // NTP server polling — every 5 minutes. Previously only ran when an admin
  // clicked "Poll Now" on the NTP page, so the dashboard showed stale (or,
  // combined with a separate response-shape bug, no) data indefinitely.
  cron.schedule('*/5 * * * *', () => {
    ntp.pollAll().catch(err => console.error('[scheduler] ntp-poll error:', err.message));
  });

  // Upstream internet/DNS connectivity check — every 2 minutes. Only runs on
  // the node that can actually write to Postgres; a standby's read-only
  // replica would reject the insert (same reasoning as every other job in
  // this RUN_CRON_JOBS-gated section).
  cron.schedule('*/2 * * * *', () => {
    internetHealth.runCheck().catch(err => console.error('[scheduler] internet-health error:', err.message));
  });

  // ClassPulse lessons that were open until a date
  cron.schedule('* * * * *', () => {
    endOverdue().catch(err => console.error('[scheduler] classpulse-due error:', err.message));
  });

  // ClassPulse response retention purge — daily 3:30am.
  // Deletes responses for sessions that ended more than classpulse_response_retention_days
  // days ago; 0 or unset means keep forever.
  nightly('03:30', async () => {
    try {
      const { rows } = await query(`SELECT value FROM settings WHERE key = 'classpulse_response_retention_days'`);
      // A practice run that was left open
      await query("DELETE FROM classpulse_sessions WHERE is_practice AND started_at < NOW() - INTERVAL '12 hours'");
      const days = parseInt(rows[0]?.value, 10);
      await keepEnded();
      // Questions without a lesson, once nothing is left of them
      await query("DELETE FROM classpulse_lessons l WHERE quick AND created_at < NOW() - INTERVAL '1 day' AND NOT EXISTS (SELECT 1 FROM classpulse_sessions s WHERE s.lesson_id = l.id)");
      if (!days || days <= 0) return;
      for (const table of ['classpulse_responses', 'classpulse_card_progress', 'classpulse_card_examples', 'classpulse_checks', 'classpulse_video_progress', 'classpulse_video_runs', 'classpulse_scores', 'classpulse_notes', 'classpulse_ink']) await query(
        `DELETE FROM ${table}
         WHERE session_id IN (
           SELECT id FROM classpulse_sessions
           WHERE ended_at IS NOT NULL
             AND ended_at < NOW() - ($1 || ' days')::interval
         )`,
        [days]
      );
    } catch (err) {
      console.error('[scheduler] classpulse-response-purge error:', err.message);
    }
  });

  // AI chats: delete the ones past their keep-until date, and remind
  // reviewers each morning of anything still waiting. Without a school time
  // zone the clock is UTC, where noon is before school starts across the US.
  nightly('03:40', () => {
    aiChats.purgeOld().catch(err => console.error('[scheduler] ai-chat clean-up error:', err.message));
  });
  nightly((zone) => (zone === 'UTC' ? '12:00' : '07:00'), () => {
    aiChats.sendDailyReminder().catch(err => console.error('[scheduler] ai-chat reminder error:', err.message));
  });

  // Last month's filtering report, and ones whose email failed. Without a
  // school time zone the clock is UTC, so wait until the month is over there.
  nightly((zone) => (zone === 'UTC' ? '12:15' : '06:15'), () => {
    require('./filteringReports').runMonthly().catch(err => console.error('[scheduler] filtering report error:', err.message));
  });

  // Sites opened for a while by an unblock request — daily 3:40am.
  nightly('03:40', () => {
    require('./siteAccess').prune().catch(err => console.error('[scheduler] site access clean-up error:', err.message));
  });

  // Found Macs — daily 3:40am. Deletes where they were while lost.
  nightly('03:40', () => {
    macLocation.pruneTrails().catch(err => console.error('[scheduler] mac-location prune error:', err.message));
  });

  // Screen time, app use and uses of override codes — daily 3:45am.
  nightly('03:45', () => {
    require('./evidenceRetention').prune().catch(err => console.error('[scheduler] screenshot and chat file prune error:', err.message));
    require('./usageRetention').prune().catch(err => console.error('[scheduler] screen time and app use prune error:', err.message));
    macControl.prune().catch(err => console.error('[scheduler] mac-control prune error:', err.message));
    require('./studentCards').prune().catch(err => console.error('[scheduler] student cards prune error:', err.message));
    staffCodes.prune().catch(err => console.error('[scheduler] override-codes prune error:', err.message));
    require('./usage').prune().catch(err => console.error('[scheduler] page use prune error:', err.message));
    lockHistory.prune().catch(err => console.error('[scheduler] lock-history prune error:', err.message));
  });

  // Passive mode results older than 400 days — daily 5:35am.
  nightly('05:35', () => {
    require('./passiveMode').prune().catch(err => console.error('[scheduler] passive-mode prune error:', err.message));
  });

  // Prune old internet-health rows — daily 5:30am.
  nightly('05:30', () => {
    internetHealth.pruneOldChecks().catch(err => console.error('[scheduler] internet-health prune error:', err.message));
  });

  // Browsing-log retention — daily 4:10am. drop_chunks efficiently removes
  // whole TimescaleDB chunks older than dns_log_retention_days from the two
  // browsing-log hypertables (DNS queries + extension page history — the same
  // class of student browsing data, so one setting governs both). Unset or 0
  // means keep forever (no-op). Runs only where the DB is writable, like every
  // other job in this RUN_CRON_JOBS-gated section.
  nightly('04:10', async () => {
    try {
      const { rows } = await query(`SELECT value FROM settings WHERE key = 'dns_log_retention_days'`);
      const days = parseInt(rows[0]?.value, 10);
      if (!days || days <= 0) return;
      for (const table of ['dns_logs', 'browser_history']) {
        await query(
          `SELECT drop_chunks($1, older_than => ($2 || ' days')::interval)`,
          [table, days]
        ).catch(err => console.error(`[scheduler] retention drop_chunks(${table}) failed:`, err.message));
      }
      console.log(`[scheduler] applied ${days}-day retention to browsing logs`);
    } catch (err) {
      console.error('[scheduler] browsing-log-retention error:', err.message);
    }
  });

  // Wallboard metrics sampler — every minute. Records each cluster member's
  // /metrics snapshot (local in-process, peers over HTTP) into
  // node_metrics_history for the wallboard graphs, and prunes past 48h.
  // Runs only where the DB is writable, like everything else in this section.
  cron.schedule('* * * * *', () => {
    metricsHistory.sampleClusterMetrics().catch(err => console.error('[scheduler] metrics-sample error:', err.message));
  });

  // Scheduled config backups — per-minute boundary check against the
  // configured HH:MM slot (bell-schedule idiom). Only the cron-jobs node
  // runs this, so backup files accumulate on the primary.
  cron.schedule('* * * * *', () => {
    scheduledBackup.maybeRun().catch(err => console.error('[scheduler] scheduled-backup error:', err.message));
    scheduledBackup.sendCopies().catch(err => console.error('[scheduler] SFTP backup error:', err.message));
  });
}

module.exports = {
  startScheduler, drainDnsLog, expirePenaltyBox, insertDnsLogBatch,
  drainTabEvents, insertBrowserHistoryBatch, autoStartLessons, endScheduledLessons,
  nightly, runNightlyJobs,
};
