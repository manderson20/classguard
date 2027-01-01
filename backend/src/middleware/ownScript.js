const clusterLink = require('../services/clusterLink');

// For scripts on this server: INTERNAL_SECRET proves that they can read .env.
const ownScript = async (req, res, next) => {
  if (await clusterLink.whoCalls(req).catch(() => null) !== 'local') return res.status(403).json({ error: 'Only for this server itself' });
  next();
};

module.exports = { ownScript };
