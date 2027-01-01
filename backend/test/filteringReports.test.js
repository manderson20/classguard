// The monthly filtering report. The last test needs the migrated test database.
process.env.JWT_SECRET ||= 'test-secret';
const HAS_DB = !!process.env.DATABASE_URL;
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const reports = require('../src/services/filteringReports');

test('knows the month before, and where it starts and ends', () => {
  assert.equal(reports.lastMonth('2027-01-01'), '2026-12');
  assert.equal(reports.lastMonth('2027-03-31'), '2027-02');
  assert.deepEqual(reports.bounds('2028-02'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(reports.bounds('2026-12'), ['2026-12-01', '2026-12-31']);
});

// Just enough of a mail server to receive one message.
function mailServer() {
  const mails = [];
  const server = net.createServer((socket) => {
    let data = null;
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString();
      if (data !== null) {
        data += text;
        if (data.endsWith('\r\n.\r\n')) { mails.push(data); data = null; socket.write('250 ok\r\n'); }
      } else if (/^DATA/i.test(text)) { data = ''; socket.write('354 go\r\n'); }
      else if (/^QUIT/i.test(text)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    });
    socket.on('error', () => {});
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, mails, port: server.address().port })));
}

test('keeps a report, shows a failed email, and tries again', { skip: !HAS_DB && 'needs DATABASE_URL' }, async () => {
  const { query } = require('../src/db');
  const keys = ['smtp_host', 'smtp_port', 'smtp_from', 'smtp_user', 'smtp_secure', 'filtering_report_emails'];
  const { rows: before } = await query('SELECT key, value FROM settings WHERE key = ANY($1)', [keys]);
  const set = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);
  const { server, mails, port } = await mailServer();
  await query('DELETE FROM filtering_reports');
  await query('DELETE FROM settings WHERE key = ANY($1)', [keys]);
  try {
    assert.deepEqual(await reports.runMonthly(), [], 'off until someone enters an address');
    await assert.rejects(reports.setEmails(['not an address']), /isn't an email address/);
    await reports.setEmails(['it@example.org', ' office@example.org ', 'it@example.org']);

    const [failed] = await reports.runMonthly();
    assert.equal(failed.sent, false);
    let [report] = (await reports.overview()).reports;
    assert.match(report.email_error, /Email isn't set up/);
    assert.equal(report.emailed_at, null);

    await set('smtp_host', '127.0.0.1');
    await set('smtp_port', String(port));
    await set('smtp_from', 'classguard@example.org');
    assert.equal((await reports.runMonthly())[0].sent, true, 'tried again');
    assert.deepEqual(await reports.runMonthly(), [], 'sent only once');
    [report] = (await reports.overview()).reports;
    assert.equal(report.email_error, null);
    assert.equal(report.emailed_to, 'it@example.org, office@example.org');
    assert.equal(mails.length, 1);
    assert.match(mails[0], new RegExp(`filename=filtering-report-${report.month}\\.pdf`));
    const pdf = await reports.pdf(report.month);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');

    assert.equal(await reports.pdf("x' OR 1=1"), null);
  } finally {
    server.close();
    await query('DELETE FROM filtering_reports');
    await query('DELETE FROM settings WHERE key = ANY($1)', [keys]);
    for (const { key, value } of before) await set(key, value);
  }
});
