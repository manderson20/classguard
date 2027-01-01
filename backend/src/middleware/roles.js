// Only used for what no role can grant (see services/permissionCatalog.js).
// Everything else goes through middleware/permissions.js.
const requireSuperadmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
  if (req.user.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only a super admin can do this' });
  }
  req.allowedBy = 'superadmin'; // for changeRecorder.js
  next();
};
requireSuperadmin.access = { superadmin: true };

module.exports = { requireSuperadmin };
