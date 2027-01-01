// Test files run at the same time, but there is only one row of Mac app
// settings. A test file that changes it holds this lock from start to end.
let client;

async function lockMacAppConfig(pool) {
  client = await pool.connect();
  await client.query("SELECT pg_advisory_lock(hashtext('test:mac_app_config'))");
}

// Closing the connection gives up the lock.
const unlockMacAppConfig = () => client?.release(true);

module.exports = { lockMacAppConfig, unlockMacAppConfig };
