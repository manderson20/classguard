// Sample data for the version the test starts from. It goes through that
// version's API where it can, so a change to one of these calls needs the old
// form here until the change has reached the stable version.
import { writeFileSync } from 'node:fs';
import { api, sql, PASSWORD, ADMIN, TEACHER, STATE } from './lib.js';

const { token } = await api('POST', '/auth/setup', null, { email: ADMIN, password: PASSWORD, fullName: 'Ada Admin' });
const post = (path, body) => api('POST', path, token, body);
const addUser = (email, fullName, role) => post('/users', { email, fullName, role, password: PASSWORD });

await api('PUT', '/dns/settings', token, { upstream_ipv4: process.argv[2] });
await api('PUT', '/settings', token, {
  setup_wizard_complete: 'true',
  extension_oauth_client_id: 'server-test.apps.googleusercontent.com',
});

const teacher = await addUser(TEACHER, 'Theo Teacher', 'teacher');
const student = await addUser('student1@school.test', 'Student One', 'student');
const student2 = await addUser('student2@school.test', 'Student Two', 'student');

const schoolClass = await post('/classes', { name: 'Science 1', teacher_id: teacher.id });
for (const { id } of [student, student2]) await post(`/classes/${schoolClass.id}/members`, { user_id: id });
const group = await post('/groups', { name: 'Robotics' });
await post(`/groups/${group.id}/members`, { user_id: student.id });

const policy = await post('/policies', { name: 'Whole school', is_default: true });
await api('PATCH', `/policies/${policy.id}`, token, { is_network_policy: true });
await post(`/policies/${policy.id}/rules`, { domain: 'blocked-site.example', rule_type: 'deny' });
await post(`/policies/${policy.id}/rules`, { domain: 'allowed-site.example', rule_type: 'allow' });

const zone = await post('/dns/zones', { name: 'school.test' });
await post(`/dns/zones/${zone.id}/records`, { name: 'printer', type: 'A', value: '10.1.2.3' });

const teacherToken = (await api('POST', '/auth/login', null, { email: TEACHER, password: PASSWORD })).token;
const lesson = await api('POST', '/classpulse/lessons', teacherToken, { title: 'Volcanoes', class_id: schoolClass.id });

// What only devices, other systems or time would add.
const add = (query) => sql(query).split('\n')[0];
const session = add(`INSERT INTO classpulse_sessions (lesson_id, teacher_id, class_id, join_code, mode)
  VALUES ('${lesson.id}', '${teacher.id}', '${schoolClass.id}', 'TEST01', 'live') RETURNING id`);
const subnet = add(`INSERT INTO dhcp_subnets (kea_subnet_id, subnet, label, pool_start, pool_end)
  VALUES (1, '10.9.0.0/24', 'Library', '10.9.0.10', '10.9.0.200') RETURNING id`);
const aiChat = add(`INSERT INTO ai_conversations (user_id, audience, service, client_key)
  VALUES ('${student.id}', 'student', 'chatgpt', 'server-test') RETURNING id`);
sql(`
INSERT INTO ai_chat_turns (conversation_id, client_id, prompt, reply) VALUES ('${aiChat}', gen_random_uuid(), 'Why do volcanoes erupt?', 'Pressure.');
INSERT INTO infoseciq_campaigns (id, name) VALUES ('campaign-1', 'Fall training');
WITH controller AS (INSERT INTO network_controllers (name, vendor, is_active) VALUES ('Switches', 'unifi', false) RETURNING id)
  INSERT INTO network_clients (controller_id, mac, hostname) SELECT id, '02:00:00:00:00:01', 'library-pc' FROM controller;
INSERT INTO devices (device_identifier, device_type, hostname, current_user_id, last_seen_at) VALUES ('SERIAL1', 'chromebook', 'cb-1', '${student.id}', NOW());
INSERT INTO mac_app_devices (serial_number, computer_name, console_user, app_version, last_seen_at) VALUES ('MAC1', 'mac-1', 'student2', '0.3.0', NOW());
INSERT INTO screen_time_intervals (student_id, device_id, started_at, ended_at, last_heartbeat_at)
  SELECT '${student.id}', d.id, NOW() - i * INTERVAL '1 day' - INTERVAL '40 min', NOW() - i * INTERVAL '1 day', NOW() - i * INTERVAL '1 day'
  FROM devices d, generate_series(1, 300) i;
INSERT INTO teacher_actions (teacher_id, student_id, class_id, action_type, detail) VALUES ('${teacher.id}', '${student.id}', '${schoolClass.id}', 'lock', 'Eyes up');
INSERT INTO lesson_sessions (class_id, teacher_id, is_active, started_at, ended_at, name)
  VALUES ('${schoolClass.id}', '${teacher.id}', false, NOW() - INTERVAL '1 day', NOW() - INTERVAL '23 hours', 'Yesterday');
INSERT INTO unblock_requests (domain, student_id, requester_email, requester_name, reason) VALUES ('blocked-site.example', '${student.id}', 'student1@school.test', 'Student One', 'Homework');
INSERT INTO browser_history (user_id, url, title, action) SELECT '${student.id}', 'https://example.org/' || i, 'Page ' || i, 'allowed' FROM generate_series(1, 500) i;
INSERT INTO dns_logs (user_id, domain, action, queried_at, source_ip)
  SELECT '${student.id}', 'site' || i || '.example', CASE WHEN i % 5 = 0 THEN 'blocked' ELSE 'allowed' END, NOW() - i * INTERVAL '5 min', '10.0.0.9'
  FROM generate_series(1, 5000) i;`);

// For the addresses of pages about one thing, by the name App.jsx gives it.
writeFileSync(STATE, JSON.stringify({ pages: {
  classId: schoolClass.id, userId: student.id, policyId: policy.id, subnetId: subnet, mac: '02:00:00:00:00:01', slug: 'settings',
  '/classpulse/lessons/:id': lesson.id, '/classpulse/sessions/:id': session, '/admin/ai-chats/:id': aiChat, '/admin/infoseciq/campaigns/:id': 'campaign-1',
} }));
console.log('Added');
