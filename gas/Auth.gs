/**
 * Auth.gs — identity resolution and the single authorisation gate.
 *
 * The web app is deployed "execute as the owner" so the workbook stays private
 * and anonymous participants never need Drive access. In that mode Apps Script
 * discloses the viewer's Google email only for accounts inside the owner's
 * Workspace domain. Everywhere else the email is an empty string, which this
 * module treats as "unverified" and denies administrative access.
 *
 * Consequences, applied deliberately:
 *  - Administrators must belong to the deployment's Workspace domain and exist
 *    in the Users worksheet. A browser-supplied email, role or query parameter
 *    is never consulted.
 *  - Anonymous visitors are served only the public registration portal.
 *  - Staff whose account lives outside the domain may use an emailed six-digit
 *    code, enabled explicitly with the EXTERNAL_STAFF_SIGNIN property.
 *  - The deployment owner account is refused as a viewer so a deployment that
 *    fails to disclose the viewer cannot silently hand over owner privileges.
 */

var SIGN_IN = {
  CODE_TTL_MS: 10 * 60 * 1000,
  CODE_MAX_ATTEMPTS: 5,
  CODES_PER_HOUR: 5,
  TOKEN_TTL_MS: 8 * 60 * 60 * 1000,
  CODE_PREFIX: 'SIGNIN_CODE:',
  TOKEN_PREFIX: 'SIGNIN_TOKEN:',
  RATE_PREFIX: 'SIGNIN_RATE:',
  MAX_TOKENS: 400
};

var __SESSION_CACHE = null;
var __REQUEST_TOKEN = null;
var __TOKEN_SESSION = null;

function viewerIdentity_() {
  var active = '';
  var effective = '';
  try { active = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase(); } catch (err) { active = ''; }
  try { effective = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase(); } catch (err) { effective = ''; }
  return {
    email: active,
    effectiveEmail: effective,
    sameAccountAsEffective: !!active && active === effective
  };
}

function normaliseEmail_(value) {
  return String(value === null || value === undefined ? '' : value).trim().toLowerCase();
}

function isStaffDomain_(email) {
  var domain = String(CONFIG.STAFF_DOMAIN || '').toLowerCase();
  if (!domain) return true;
  var text = normaliseEmail_(email);
  return text.length > domain.length + 1 && text.slice(-(domain.length + 1)) === '@' + domain;
}

function authError_(message, code) {
  return new AppError_(message, code || 'UNAUTHENTICATED');
}

/**
 * Resolves the signed-in administrator. Throws an AppError_ when the caller is
 * not a verified, active, registered user. Never returns a partial session.
 */
function getSession_(options) {
  var opts = options || {};
  if (__SESSION_CACHE && !opts.noCache) return __SESSION_CACHE;

  var identity = viewerIdentity_();
  var email = identity.email;

  if (email) {
    var owner = ownerViewerEmail_();
    if (owner && email === owner && !opts.allowOwner) {
      throw authError_(
        'This browser is signed in as the account that runs the deployment. Sign in with your own UniSZA account.',
        'OWNER_ACCOUNT'
      );
    }
    if (!isStaffDomain_(email) && !findRecord_('users', 'Email', email)) {
      throw authError_(
        'The account ' + email + ' is not registered for this portal.',
        'NOT_REGISTERED'
      );
    }

    var user = findRecord_('users', 'Email', email);
    if (!user) {
      throw authError_(
        'The account ' + email + ' is not registered in the users list. Ask a PPS administrator to add it.',
        'NOT_REGISTERED'
      );
    }
    var session = Perm.buildSession(user);
    if (!Perm.isActive(session)) {
      throw authError_('This account is not active. Contact the administrator.', 'INACTIVE');
    }
    __SESSION_CACHE = session;
    if (opts.recordLogin !== false) touchLastLogin_(user);
    return session;
  }

  var external = resolveExternalToken_(__REQUEST_TOKEN);
  if (external) {
    __SESSION_CACHE = external.session;
    if (opts.recordLogin !== false) touchLastLogin_(external.user);
    return __SESSION_CACHE;
  }

  throw authError_(
    'The portal could not verify your Google account. Open this link in a browser signed in with your UniSZA account.',
    'IDENTITY_UNAVAILABLE'
  );
}

function requireCapability_(capability) {
  var session = getSession_();
  Perm.assertCapability(session, capability);
  return session;
}

function requireAnyCapability_(capabilities) {
  var session = getSession_();
  var allowed = (capabilities || []).some(function (capability) { return Perm.has(session, capability); });
  if (!allowed) {
    throw new AppError_('Your role does not permit this action.', 'FORBIDDEN');
  }
  return session;
}

function requireSuperAdmin_() {
  return requireCapability_('settings.manage');
}

function touchLastLogin_(user) {
  try {
    var last = user.LastLogin ? new Date(String(user.LastLogin).replace(' ', 'T')).getTime() : 0;
    if (last && (Date.now() - last) < 30 * 60 * 1000) return;
    updateRecord_('users', user.UserID, { LastLogin: nowIso_() });
  } catch (err) {
    // A convenience timestamp must never block a request.
  }
}

/* -------------------------------------------------- external staff sign-in */

function signInRateLimit_(email) {
  var key = SIGN_IN.RATE_PREFIX + email;
  var cached = CacheService.getScriptCache().get(key);
  var count = Number(cached || 0) + 1;
  if (count > SIGN_IN.CODES_PER_HOUR) {
    throw authError_('Too many sign-in codes were requested for this address. Try again later.', 'SIGNIN_RATE_LIMITED');
  }
  CacheService.getScriptCache().put(key, String(count), 3600);
}

function signInEligible_(email) {
  var target = normaliseEmail_(email);
  if (!/@[^@\s]+\.[^@\s]+$/.test(target)) return null;
  if (!externalStaffSignInEnabled_()) return null;
  var user = findRecord_('users', 'Email', target);
  if (!user) return null;
  var session = Perm.buildSession(user);
  if (!Perm.isActive(session)) return null;
  return user;
}

function sendSignInCode_(user, code) {
  var minutes = Math.round(SIGN_IN.CODE_TTL_MS / 60000);
  MailApp.sendEmail({
    to: user.Email,
    name: CONFIG.SYSTEM_NAME,
    subject: CONFIG.SYSTEM_SHORT + ' sign-in code / kod masuk',
    htmlBody:
      '<p>Hello ' + escapeHtml_(user.FullName || 'there') + ',</p>' +
      '<p>Your ' + escapeHtml_(CONFIG.SYSTEM_SHORT) + ' sign-in code is ' +
      '<strong style="font-size:20px;letter-spacing:3px">' + code + '</strong></p>' +
      '<p>It expires in ' + minutes + ' minutes and can be used once.</p>' +
      '<p>If you did not request this code, ignore this email and tell the PPS office.</p>',
    body:
      'Hello ' + (user.FullName || 'there') + ',\n\n' +
      'Your ' + CONFIG.SYSTEM_SHORT + ' sign-in code is ' + code + '.\n' +
      'It expires in ' + minutes + ' minutes and can be used once.\n\n' +
      'If you did not request this code, ignore this email and tell the PPS office.\n'
  });
}

function mintExternalToken_(email) {
  pruneExternalTokens_();
  var token = newToken_();
  PropertiesService.getScriptProperties().setProperty(
    SIGN_IN.TOKEN_PREFIX + sha256_(token),
    JSON.stringify({ e: normaliseEmail_(email), x: Date.now() + SIGN_IN.TOKEN_TTL_MS })
  );
  return token;
}

function pruneExternalTokens_() {
  var all = PropertiesService.getScriptProperties().getProperties();
  var keys = Object.keys(all).filter(function (key) { return key.indexOf(SIGN_IN.TOKEN_PREFIX) === 0; });
  var now = Date.now();
  keys.forEach(function (key) {
    var record = null;
    try { record = JSON.parse(all[key]); } catch (err) { record = null; }
    if (!record || !record.x || record.x < now) {
      PropertiesService.getScriptProperties().deleteProperty(key);
    }
  });
}

function resolveExternalToken_(token) {
  var value = String(token || '');
  if (!/^[a-f0-9]{40,80}$/.test(value)) return null;
  if (__TOKEN_SESSION !== null) return __TOKEN_SESSION || null;

  var raw = PropertiesService.getScriptProperties().getProperty(SIGN_IN.TOKEN_PREFIX + sha256_(value));
  if (!raw) { __TOKEN_SESSION = false; return null; }
  var record = null;
  try { record = JSON.parse(raw); } catch (err) { record = null; }
  if (!record || !record.x || record.x < Date.now()) {
    PropertiesService.getScriptProperties().deleteProperty(SIGN_IN.TOKEN_PREFIX + sha256_(value));
    __TOKEN_SESSION = false;
    return null;
  }
  var user = findRecord_('users', 'Email', normaliseEmail_(record.e));
  if (!user) { __TOKEN_SESSION = false; return null; }
  var session = Perm.buildSession(user);
  if (!Perm.isActive(session)) { __TOKEN_SESSION = false; return null; }
  session.authMethod = 'TOKEN';
  __TOKEN_SESSION = { session: session, user: user };
  return __TOKEN_SESSION;
}

function revokeExternalToken_(token) {
  var value = String(token || '');
  if (!value) return false;
  var key = SIGN_IN.TOKEN_PREFIX + sha256_(value);
  var exists = !!PropertiesService.getScriptProperties().getProperty(key);
  PropertiesService.getScriptProperties().deleteProperty(key);
  return exists;
}
