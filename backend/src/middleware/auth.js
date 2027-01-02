const jwt = require('jsonwebtoken');
const config = require('../config');
const { getAccess } = require('../services/permissions');
const { isOver } = require('../services/signIns');
const lessonSignIns = require('../services/lessonSignIns');
const { whoCalls } = require('../services/clusterLink');

// Internal services (dns-engine) call a handful of routes server-to-server
// with no user session — e.g. resolving a student's effective policy on a
// DNS query. They authenticate with a shared secret instead of a JWT, same
// pattern as routes/radius.js's radiusSecret middleware. Granted the highest
// role so permission checks downstream pass naturally. ClassGuard's other
// servers use a secret of their own, see services/clusterLink.js.
const isInternalRequest = (req) => whoCalls(req).catch(() => null);

// Adds the person's current account type and permissions to a verified token.
// The token's own role is only a snapshot from sign-in, so taking a role away
// has to be looked up here rather than waiting for the token to expire.
// Returns null when the account is gone, turned off or signed out. Student tokens skip
// the lookup: they grant nothing, and every student device polls the API. Only a
// sign-in with a printed card is looked up (services/lessonSignIns.js).
async function loadUser(claims) {
  if (claims.lessonSignIn && !await lessonSignIns.isOpen(claims)) return null;
  if (claims.role === 'student') return { ...claims, permissions: new Set() };
  const access = await getAccess(claims.userId);
  if (!access || !access.active) return null;
  // Viewing as someone only ever means as a teacher (routes/impersonation.js). It
  // ends with the sign-in of the administrator, not with the teacher's.
  if (claims.impersonatedBy && access.role !== 'teacher') return null;
  const signedIn = claims.impersonatedBy ? await getAccess(claims.impersonatedBy.id) : access;
  if (!signedIn?.active || isOver(claims, signedIn.since)) return null;
  return { ...claims, role: access.role, permissions: new Set(access.permissions), limits: access.limits || {}, classPlaces: access.classPlaces || {} };
}

const authenticate = async (req, res, next) => {
  const caller = await isInternalRequest(req);
  if (caller) {
    req.fromCluster = caller === 'cluster';
    req.user = { userId: null, email: 'internal-service', role: 'superadmin' };
    return next();
  }

  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  let claims;
  try {
    claims = jwt.verify(header.slice(7), config.jwt.secret);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  try {
    req.user = await loadUser(claims);
  } catch (err) {
    console.error('[auth] access lookup failed:', err.message);
    return res.status(503).json({ error: 'Could not check your access. Try again in a moment.' });
  }
  if (!req.user) return res.status(401).json({ error: 'You are signed out. Sign in again.' });
  next();
};
authenticate.access = { authenticated: true };

module.exports = { authenticate, loadUser };
