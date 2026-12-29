// Where a Mac is, from the ClassGuard app on it. Location is private student
// data, so what is kept is as little as finding a lost Mac needs:
//   - A Mac only reports when this server asks it to, and a location that
//     wasn't asked for is thrown away.
//   - "lost" mode asks only Macs that are marked lost. "always" mode asks
//     every Mac, but keeps just the latest place of one that isn't lost.
//   - A lost Mac's trail is deleted KEEP_TRAIL_DAYS after it is found.
const { query, withTransaction } = require('../db');

const MODES           = ['lost', 'always'];
const STATUSES        = ['granted', 'denied', 'not_asked', 'services_off'];
const KEEP_TRAIL_DAYS = 30;
// Seconds between reports.
const EVERY_LOST      = 300;
const EVERY_ALWAYS    = 900;
// Without Wi-Fi to go by, macOS can answer with the middle of the time zone.
const MAX_ACCURACY_M  = 10_000;
const MAX_AGE_S       = 3600;

function parseLocation(value) {
  if (!value || typeof value !== 'object') return null;
  const { latitude, longitude, accuracy, age } = value;
  if (![latitude, longitude, accuracy, age].every(Number.isFinite)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (accuracy < 0 || accuracy > MAX_ACCURACY_M || age < 0 || age > MAX_AGE_S) return null;
  return { latitude, longitude, accuracy: Math.round(accuracy), age };
}

const parseStatus = (value) => (STATUSES.includes(value) ? value : null);

const reportEvery = ({ mode, lost }) => {
  if (lost) return EVERY_LOST;
  return mode === 'always' ? EVERY_ALWAYS : null;
};

// Saves what a Mac sent, if it was asked for. Returns what to ask it next.
async function handleCheckIn({ serial, mode, location, ip }) {
  const { rows: [report] } = await query(
    'SELECT id FROM mac_lost_reports WHERE serial_number = $1 AND found_at IS NULL', [serial]
  );
  const place = parseLocation(location);
  if (place && (report || mode === 'always')) {
    const values = [serial, place.latitude, place.longitude, place.accuracy, ip, place.age];
    if (report) {
      // At most one a minute, whatever a Mac sends.
      await query(
        `INSERT INTO mac_locations (serial_number, latitude, longitude, accuracy_m, ip, measured_at, report_id)
         SELECT $1::text, $2::float8, $3::float8, $4::int, $5::text, NOW() - make_interval(secs => $6), id FROM mac_lost_reports
         WHERE id = $7 AND found_at IS NULL AND NOT EXISTS (
           SELECT 1 FROM mac_locations WHERE report_id = $7 AND received_at > NOW() - INTERVAL '50 seconds')`,
        [...values, report.id]
      );
    } else {
      // Checks the mode again, so a report that was on its way when "always"
      // was switched off isn't kept.
      await query(
        `INSERT INTO mac_locations (serial_number, latitude, longitude, accuracy_m, ip, measured_at)
         SELECT $1::text, $2::float8, $3::float8, $4::int, $5::text, NOW() - make_interval(secs => $6) FROM mac_app_config WHERE location_mode = 'always'
         ON CONFLICT (serial_number) WHERE report_id IS NULL DO UPDATE SET
           latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, accuracy_m = EXCLUDED.accuracy_m,
           ip = EXCLUDED.ip, measured_at = EXCLUDED.measured_at, received_at = NOW()`,
        values
      );
    }
  }
  return { is_lost: !!report, location_every: reportEvery({ mode, lost: !!report }) };
}

const audit = (client, user, action, details) => client.query(
  `INSERT INTO audit_log (actor_id, action, target_type, details) VALUES ($1, $2, 'mac', $3)`,
  [user.userId, action, JSON.stringify(details)]
);

async function setMode(mode, user) {
  await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE mac_app_config SET location_mode = $1, updated_at = NOW(),
         location_confirmed_by = CASE WHEN $1 = 'always' THEN $2 END,
         location_confirmed_at = CASE WHEN $1 = 'always' THEN NOW() END
       WHERE location_mode <> $1`,
      [mode, user.email]
    );
    if (!rowCount) return;
    if (mode === 'lost') await client.query('DELETE FROM mac_locations WHERE report_id IS NULL');
    await audit(client, user, 'mac_location_mode', { mode, confirmed: mode === 'always' });
  });
}

const pruneTrails = () => query(
  `DELETE FROM mac_locations l USING mac_lost_reports r
   WHERE l.report_id = r.id AND r.found_at < NOW() - make_interval(days => $1)`,
  [KEEP_TRAIL_DAYS]
);

module.exports = {
  MODES, KEEP_TRAIL_DAYS, parseLocation, parseStatus, reportEvery, handleCheckIn, audit, setMode, pruneTrails,
};
