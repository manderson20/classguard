// When the bell rings for a class today. Its schedule is its students' (School
// Hours), on the school's clock.
const { query } = require('../db');
const { ouWithin } = require('./ouMatch');
const schoolTime = require('./schoolTime');

// class_schedules: every class with each bell schedule its students follow.
const CLASS_SCHEDULES = `
    WITH match_mode AS (
      SELECT COALESCE((SELECT value FROM settings WHERE key = 'bell_schedule_match_mode'), 'grade_level') AS mode
    ),
    default_schedule AS (
      SELECT id FROM bell_schedules WHERE is_default = true LIMIT 1
    ),
    student_schedule AS (
      SELECT u.id AS student_id,
        COALESCE(
          CASE WHEN mm.mode = 'ou' THEN (
            SELECT ba.schedule_id FROM bell_schedule_assignments ba
            WHERE ba.target_type = 'ou' AND ${ouWithin('u.google_ou', 'ba.target_ou')}
            ORDER BY LENGTH(ba.target_ou) DESC LIMIT 1
          ) END,
          CASE WHEN mm.mode = 'grade_level' THEN (
            SELECT ba.schedule_id FROM bell_schedule_assignments ba
            WHERE ba.target_type = 'grade_level' AND ba.target_grade_level = u.grade_level
            LIMIT 1
          ) END,
          (SELECT id FROM default_schedule)
        ) AS schedule_id
      FROM users u, match_mode mm
      WHERE u.role = 'student'
    ),
    class_schedules AS (
      SELECT DISTINCT c.id AS class_id, c.teacher_id, c.period, c.is_active, c.archived_at, c.auto_start_lessons,
        COALESCE(ss.schedule_id, (SELECT id FROM default_schedule)) AS schedule_id
      FROM classes c
      LEFT JOIN class_members cm ON cm.class_id = c.id
      LEFT JOIN student_schedule ss ON ss.student_id = cm.student_id
    )`;

// For each class id: { period_times: { starts_at, ends_at } of the class's own period
// today or null, bell_at: when the period going on now ends, or null }.
async function bells(classIds, at = new Date()) {
  const zone = await schoolTime.getTimeZone();
  const now  = schoolTime.clock(at, zone);
  const { rows } = classIds.length ? await query(`
    ${CLASS_SCHEDULES}, today AS (
      SELECT cs.class_id, bsp.period_label = cs.period AS own,
             ($3::date + bsp.start_time) AT TIME ZONE $4 AS starts_at,
             ($3::date + bsp.end_time)   AT TIME ZONE $4 AS ends_at
      FROM class_schedules cs JOIN bell_schedule_periods bsp ON bsp.schedule_id = cs.schedule_id
      WHERE cs.class_id = ANY($1::uuid[]) AND $2::int = ANY(bsp.days_of_week) AND bsp.end_time > bsp.start_time
    )
    SELECT class_id, MIN(starts_at) FILTER (WHERE own) AS starts_at, MAX(ends_at) FILTER (WHERE own) AS ends_at,
           COALESCE(MAX(ends_at) FILTER (WHERE own AND starts_at <= $5 AND ends_at > $5),
                    MIN(ends_at) FILTER (WHERE starts_at <= $5 AND ends_at > $5)) AS bell_at
    FROM today GROUP BY class_id`, [classIds, now.day, now.date, zone, at]) : { rows: [] };
  const found = new Map(rows.map(r => [r.class_id, r]));
  return new Map(classIds.map((id) => {
    const r = found.get(id);
    return [id, { period_times: r?.starts_at ? { starts_at: r.starts_at, ends_at: r.ends_at } : null, bell_at: r?.bell_at || null }];
  }));
}

module.exports = { CLASS_SCHEDULES, bells };
