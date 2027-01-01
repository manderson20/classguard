const { can, deniedMessage } = require('../services/permissions');
const { limitsOf } = require('../services/places');

const METHOD_ACTION = { GET: 'view', HEAD: 'view', DELETE: 'delete' };

// Every route must say who may use it, through one of the guards here or
// requireSuperadmin. Each guard carries an `access` label that
// test/permissions.test.js reads to prove no route was forgotten.

// requirePermission('dhcp')           the action follows the HTTP method:
//                                     GET = view, DELETE = delete, rest = edit
// requirePermission('dhcp.edit')      exactly this one, whatever the method
// requirePermission('a.view', 'b')    any one of them is enough
// A trailing options object adjusts the method rule for a whole router:
//   { editPaths: [/regex/] }          DELETEs on these paths only need edit,
//                                     e.g. removing one rule from a policy
//   { places: true }                  also for a role limited to some schools or
//                                     OUs. The handler must check everyone it
//                                     shows or changes, see services/places.js
const requirePermission = (...args) => {
  const options = typeof args.at(-1) === 'object' ? args.pop() : {};
  const resolve = (method, path) => {
    let action = METHOD_ACTION[method] || 'edit';
    if (action === 'delete' && options.editPaths?.some(re => re.test(path))) action = 'edit';
    return args.map(p => (p.includes('.') ? p : `${p}.${action}`));
  };

  const guard = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    const needed = resolve(req.method, req.path);
    const held = needed.filter(p => can(req.user, p));
    if (held.length) {
      // For ownClassesOnly: what lets them in comes from a limited role alone.
      if (held.every(p => req.user.ownClasses?.has(p))) req.ownClasses = true;
      req.allowedBy = held[0]; // for changeRecorder.js
      return next();
    }
    if (options.places && limitsOf(req.user, ...needed)) {
      req.allowedBy = needed.find(p => limitsOf(req.user, p));
      return next();
    }
    res.status(403).json({ error: deniedMessage(needed[0]), permission: needed[0] });
  };
  guard.access = { resolve, places: !!options.places };
  return guard;
};

// Any staff account. Only for things with nothing sensitive in them, like
// help articles and school names.
const requireStaff = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
  if (!req.user.role || req.user.role === 'student') {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};
requireStaff.access = { staff: true };

// Should this request be limited to the person's own classes and students?
// Seeing every class needs classes.view, acting on them needs any_class.edit.
// A Classroom permission from a role limited to some places never reaches past the
// person's own classes, whatever their other roles give.
const ownClassesOnly = (req) => !!req.ownClasses ||
  !can(req.user, req.method === 'GET' ? 'classes.view' : 'any_class.edit');

// Endpoints for scripts on the server itself, which call the API directly on
// 127.0.0.1:3001 and have no account. nginx forwards all of /api/ and always
// adds these headers, so a request carrying them came from the network.
const localOnly = (req, res, next) => {
  if (req.headers['x-real-ip'] || req.headers['x-forwarded-for']) {
    return res.status(403).json({ error: 'Only available on the server itself' });
  }
  next();
};
localOnly.access = { local: true };

module.exports = { requirePermission, requireStaff, ownClassesOnly, localOnly };
