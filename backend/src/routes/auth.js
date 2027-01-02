const express = require('express');
const crypto  = require('crypto');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const { google: googleApis } = require('googleapis');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { readOnlyAreas, can } = require('../services/permissions');
const { isClassroom } = require('../services/permissionCatalog');
const { namesFor: placeNames } = require('../services/places');
const { getServiceAccountAuth, getOuRoleRules, resolveAccountFromOu, ACCOUNT_TYPE_SQL } = require('../services/google');
const { getGoogleConfig, refusal } = require('../services/googleSignIn');
const siteMove = require('../services/siteMove');
const { googleAddress } = require('../services/peopleSync');
const signIns = require('../services/signIns');
const { hashPassword, verifyPassword } = require('../services/passwordHash');

const router = express.Router();

// Brute-force guard on credential-checking endpoints specifically — the
// general /api/ limiter (index.js) is sized for dashboard polling, not for
// stopping password guessing, so login/google get their own tighter one.
// Only failed sign-ins count: a whole school can arrive from one public address
// in the morning. 20 for one account from one address, 100 for the address.
const failedSignIns = (max, keys) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, ...keys,
  message: { error: 'Too many login attempts — try again in a few minutes' },
});
const perAccount = failedSignIns(20, { keyGenerator: (req) => `${ipKeyGenerator(req.ip)} ${String(req.body?.email || '').trim().toLowerCase().slice(0, 254)}` });
const perAddress = failedSignIns(100);

function publicUser(user) {
  return {
    id:       user.id,
    email:    user.email,
    name:     user.full_name,
    role:     user.role,
    photoUrl: user.photo_url,
  };
}

// ---------------------------------------------------------------------------
// GET /api/v1/auth/setup-status
// Returns whether first-run setup is still needed (no users in DB).
// ---------------------------------------------------------------------------
router.get('/setup-status', async (req, res) => {
  try {
    const { rows } = await query('SELECT COUNT(*) AS count FROM users');
    res.json({ needsSetup: parseInt(rows[0].count, 10) === 0 });
  } catch (err) {
    res.status(500).json({ error: 'DB unavailable' });
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/auth/public-config
// Returns non-secret settings the login page needs (Google client ID).
// ---------------------------------------------------------------------------
router.get('/public-config', async (req, res) => {
  try {
    const goog = await getGoogleConfig();
    res.json({ googleClientId: goog.clientId ?? null });
  } catch {
    res.json({ googleClientId: null });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/setup
// First-run only: creates the superadmin account with a local password.
// Fails if any user already exists.
// ---------------------------------------------------------------------------
router.post('/setup', async (req, res) => {
  const { email, password, fullName } = req.body;

  if (!email || !password || !fullName) {
    return res.status(400).json({ error: 'email, password, and fullName are required' });
  }
  if (password.length < 10) {
    return res.status(400).json({ error: 'Password must be at least 10 characters' });
  }

  try {
    const { rows: countRows } = await query('SELECT COUNT(*) AS count FROM users');
    if (parseInt(countRows[0].count, 10) > 0) {
      return res.status(409).json({ error: 'Setup already complete — use the login page' });
    }

    const hash = hashPassword(password);
    const googleId = `local:${crypto.randomBytes(8).toString('hex')}`;

    const { rows } = await query(
      `INSERT INTO users (google_id, email, full_name, given_name, role, password_hash, last_synced_at)
       VALUES ($1, $2, $3, $4, 'superadmin', $5, NOW())
       RETURNING *`,
      [googleId, email.toLowerCase().trim(), fullName, fullName.split(' ')[0], hash]
    );

    const user  = rows[0];
    const token = signIns.tokenFor(user);

    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    console.error('[auth] setup error:', err);
    res.status(500).json({ error: 'Failed to create admin account' });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/login
// Local email + password login (for accounts created via setup or by an admin).
// ---------------------------------------------------------------------------
router.post('/login', perAddress, perAccount, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password required' });
  }

  try {
    const { rows } = await query(
      'SELECT * FROM users WHERE email = $1 AND is_active = true',
      [email.toLowerCase().trim()]
    );
    const user = rows[0];

    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const only = await signIns.emergencyAccount();
    if (only && only.id !== user.id) {
      return res.status(403).json({ error: 'Passwords only work for the emergency account. Use Sign in with Google.' });
    }

    const token = signIns.tokenFor(user);
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    console.error('[auth] login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/google
// Exchange Google OAuth code for a JWT.
// ---------------------------------------------------------------------------
router.post('/google', perAddress, async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'Authorization code required' });

  try {
    const goog = await getGoogleConfig();
    if (!goog.clientId || !goog.clientSecret || !goog.redirectUri) {
      return res.status(503).json({
        error: 'Google OAuth is not configured. Ask your administrator to add credentials in Settings.',
      });
    }

    // The page sent the person to Google with the address it was opened at, and
    // Google wants the same one here. ClassHawk can have two, see siteMove.js.
    const host = String(req.get('host') || '').toLowerCase().replace(/:443$/, '');
    const redirectUri = host !== siteMove.hostOf(goog.redirectUri) && (await siteMove.names()).includes(host)
      ? `https://${host}/auth/callback` : goog.redirectUri;

    // Exchange the authorization code for tokens using fetch directly.
    // gaxios 6.x (used by google-auth-library's getToken()) passes its full
    // options object to the native fetch, which triggers ERR_STREAM_PREMATURE_CLOSE
    // on the response body read. Native fetch to the same endpoint works fine.
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id:     goog.clientId,
        client_secret: goog.clientSecret,
        redirect_uri:  redirectUri,
        grant_type:    'authorization_code',
      }),
    });
    const tokens = await tokenRes.json();
    if (tokens.error) throw new Error(tokens.error_description || tokens.error);
    siteMove.googleWorked(host).catch(err => console.error('[site-move]', err.message));

    // Use OAuth2Client only for verifyIdToken (fetches Google's public keys via GET — unaffected by the gaxios bug)
    const oauthClient = new OAuth2Client(goog.clientId);

    const ticket = await oauthClient.verifyIdToken({
      idToken:  tokens.id_token,
      audience: goog.clientId,
    });

    const payload = ticket.getPayload();
    const { sub: googleId, email, name: fullName, given_name: givenName,
            picture: photoUrl } = payload;

    const refused = await refusal(payload, goog.workspaceDomain);
    if (refused) return res.status(403).json({ error: refused });

    // Role is only ever decided here for a brand-new user (ON CONFLICT below
    // never touches role) — the OIDC token carries no OU info, so a user who
    // hasn't been through a directory sync yet (e.g. signing in the moment
    // they're hired, before the next scheduled sync) needs a direct Admin SDK
    // lookup. Best-effort: any failure here (service account not configured,
    // user not found, etc.) just falls back to 'student' rather than
    // blocking login — the next directory sync will correct it anyway.
    let role = 'student';
    let typeId = null;
    try {
      const auth  = await getServiceAccountAuth(['https://www.googleapis.com/auth/admin.directory.user.readonly']);
      const admin = googleApis.admin({ version: 'directory_v1', auth });
      const { data } = await admin.users.get({ userKey: email });
      const rules = await getOuRoleRules();
      ({ role, typeId } = resolveAccountFromOu(data.orgUnitPath, rules));
    } catch {
      // service account not configured, or this user has no directory record yet
    }

    // Conflict target is email, not google_id — same reason as google.js's
    // syncUsers: a OneRoster-imported staff/student row can have a NULL
    // google_id, and Postgres treats every NULL as distinct for a unique
    // constraint, so ON CONFLICT (google_id) would silently miss it and hit
    // the separate email-uniqueness violation on the INSERT instead.
    let user;
    try {
      const { email: savedEmail } = await googleAddress(googleId, email);
      const { rows } = await query(
        `INSERT INTO users (google_id, email, full_name, given_name, photo_url, role, account_type_id, role_source, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6::varchar, ${ACCOUNT_TYPE_SQL('$7', '$6')}, 'auto', NOW())
         ON CONFLICT (email) DO UPDATE SET
           google_id      = EXCLUDED.google_id,
           full_name      = EXCLUDED.full_name,
           given_name     = EXCLUDED.given_name,
           photo_url      = EXCLUDED.photo_url,
           last_synced_at = NOW(),
           updated_at     = NOW()
         RETURNING *`,
        [googleId, savedEmail, fullName, givenName, photoUrl, role, typeId]
      );
      user = rows[0];
    } catch (writeErr) {
      // Standby nodes have a read-only streaming replica — writes fail with
      // error code 25006 (ReadOnlySqlTransaction). Fall back to SELECT so
      // existing users can still sign in; profile updates (photo, name, etc.)
      // will catch up on the next directory sync from the primary.
      if (writeErr.code === '25006') {
        const { rows } = await query(
          `SELECT * FROM users
           WHERE google_id = $1 OR (email = $2 AND (google_id IS NULL OR google_id LIKE 'local:%'))
           ORDER BY google_id = $1 DESC NULLS LAST LIMIT 1`,
          [googleId, email]
        );
        user = rows[0];
        if (!user) throw writeErr;
      } else {
        throw writeErr;
      }
    }

    if (!user.is_active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    res.json({ token: signIns.tokenFor(user), user: publicUser(user) });
  } catch (err) {
    console.error('[auth] google error:', err.message);
    res.status(401).json({ error: 'Authentication failed' });
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/auth/me
// ---------------------------------------------------------------------------
router.get('/me', authenticate, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, email, full_name, given_name, photo_url, role, google_ou, is_active
       FROM users WHERE id = $1`,
      [req.user.userId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'User not found' });

    const { rows: roleRows } = await query(
      `SELECT r.name FROM custom_roles r
       WHERE r.base_role = $2 OR r.id IN (SELECT role_id FROM user_roles WHERE user_id = $1)
       ORDER BY r.is_builtin DESC, r.name`,
      [req.user.userId, req.user.role]
    );

    const { rows: [wizardRow] } = await query(
      `SELECT value FROM settings WHERE key = 'setup_wizard_complete'`
    );

    res.json({
      ...rows[0],
      wizardComplete: wizardRow?.value === 'true',
      // What the UI shows and hides. The routes check the same permissions
      // themselves, so this never grants anything.
      role:         req.user.role,
      roles:        roleRows.map(r => r.name),
      permissions:  [...req.user.permissions],
      // Of these, the Classroom ones that only a limited role gives.
      own_classes:  Object.keys(req.user.classPlaces || {}),
      // What only works for some schools or OUs, and their names.
      limited:      Object.keys(req.user.limits || {}).filter(p => !can(req.user, p) || isClassroom(p)),
      covers:       Object.keys(req.user.limits || {}).length ? await placeNames(req.user.userId) : [],
      readOnlyAreas: readOnlyAreas(req.user),
      // Present only when this token came from POST /impersonation/:id/start
      // (routes/impersonation.js) -- the frontend uses this to show the
      // "viewing as" banner and to know whether there's an admin session to
      // return to. Never set on a normal login token.
      impersonatedBy:          req.user.impersonatedBy || null,
      impersonationSessionId:  req.user.impersonationSessionId || null,
    });
  } catch (err) {
    console.error('[auth] me error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/refresh
// ---------------------------------------------------------------------------
router.post('/refresh', authenticate, async (req, res) => {
  // An impersonation token re-minted here with the normal expiresIn would
  // silently turn a deliberately short, audited "view as" session into a
  // persistent, untracked teacher identity -- the impersonatedBy claim
  // would either have to be dropped (losing the audit trail entirely) or
  // carried forward indefinitely (defeating the whole point of a short
  // TTL). Simplest safe answer: impersonation sessions can't be refreshed
  // at all -- end this one and start a fresh one if more time is needed.
  if (req.user.impersonatedBy) {
    return res.status(403).json({ error: 'Impersonation sessions cannot be refreshed — end this session and start a new one if more time is needed' });
  }
  // Students aren't looked up on every request (middleware/auth.js), so this is
  // where an account that was turned off stops.
  const { rows: [user] } = await query('SELECT id, email, role FROM users WHERE id = $1 AND is_active IS NOT FALSE', [req.user.userId]);
  if (!user) return res.status(401).json({ error: 'Account is no longer active' });
  res.json({ token: signIns.tokenFor(user) });
});

// DELETE /api/v1/auth/logout — ends this person's sign-ins on all their devices.
// Leaving someone else's view only ends that view.
router.delete('/logout', authenticate, async (req, res) => {
  if (req.user.userId && req.user.role !== 'student' && !req.user.impersonatedBy) {
    // A standby can't write this down, and signing out here has to work anyway.
    await signIns.endAll(req.user.userId).catch(err => console.warn('[auth] sign-ins on other devices go on:', err.message));
  }
  res.status(204).send();
});

module.exports = router;
