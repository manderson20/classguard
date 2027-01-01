// When Zabbix last read /metrics/system from this server, and when a request was
// last turned away, so Integrations > Zabbix can say whether the setup works.
// Kept in memory: it starts empty when the server restarts.
const status = { read_at: null, refused_at: null };

function watch(req, res, next) {
  res.on('finish', () => {
    // Calls from the server itself need no token, so they say nothing about Zabbix.
    if (res.statusCode === 200 && req.get('x-metrics-token')) status.read_at = new Date().toISOString();
    if (res.statusCode === 401) status.refused_at = new Date().toISOString();
  });
  next();
}

module.exports = { watch, get: () => ({ ...status }) };
