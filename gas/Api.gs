/**
 * Api.gs — the only functions the browser may call.
 *
 * google.script.run can reach any server function by name, so authorisation is
 * enforced here, in a closed allowlist, rather than by hiding buttons. Anything
 * not listed (setup, migration, seeding, raw sheet helpers) is unreachable from
 * a page, even from the browser console.
 *
 * Two surfaces exist:
 *   apiCall_       administrative operations — every handler resolves a session.
 *   publicCall_    anonymous registration — a separate, deliberately smaller
 *                  allowlist that never returns another participant's data.
 */

/* ------------------------------------------------------------- admin entry */

function apiCall(fnName, payload, token) {
  try {
    if (token) __REQUEST_TOKEN = String(token);
    var endpoints = adminEndpoints_();
    if (!Object.prototype.hasOwnProperty.call(endpoints, String(fnName))) {
      throw new AppError_('Unknown endpoint.', 'UNKNOWN_ENDPOINT');
    }
    var fn = endpoints[String(fnName)];
    if (typeof fn !== 'function') throw new AppError_('Unknown endpoint.', 'UNKNOWN_ENDPOINT');
    return fn(payload || {});
  } catch (err) {
    return fail_(err);
  }
}

function apiCallUpload(fnName, payload, blob, token) {
  try {
    if (token) __REQUEST_TOKEN = String(token);
    if (String(fnName) !== 'apiUploadResource') {
      throw new AppError_('Unknown endpoint.', 'UNKNOWN_ENDPOINT');
    }
    return apiUploadResource(payload || {}, blob || null);
  } catch (err) {
    return fail_(err);
  }
}

function adminEndpoints_() {
  return {
    apiSession: apiSession,
    apiDashboard: apiDashboard,
    apiListEvents: apiListEvents,
    apiGetEvent: apiGetEvent,
    apiSaveEvent: apiSaveEvent,
    apiPublishEvent: apiPublishEvent,
    apiSetEventStatus: apiSetEventStatus,
    apiArchiveEvent: apiArchiveEvent,
    apiRestoreEvent: apiRestoreEvent,
    apiDeleteEvent: apiDeleteEvent,
    apiDuplicateEvent: apiDuplicateEvent,
    apiSaveField: apiSaveField,
    apiDeleteField: apiDeleteField,
    apiReorderFields: apiReorderFields,
    apiListParticipants: apiListParticipants,
    apiUpdateRegistration: apiUpdateRegistration,
    apiCancelRegistration: apiCancelRegistration,
    apiRestoreRegistration: apiRestoreRegistration,
    apiAddRegistration: apiAddRegistration,
    apiRecordAttendance: apiRecordAttendance,
    apiAttendance: apiAttendance,
    apiListResources: apiListResources,
    apiUploadResource: apiUploadResource,
    apiUpdateResource: apiUpdateResource,
    apiDeleteResource: apiDeleteResource,
    apiResourcePayload: apiResourcePayload,
    apiEventReport: apiEventReport,
    apiExportParticipants: apiExportParticipants,
    apiExportSummary: apiExportSummary,
    apiListUsers: apiListUsers,
    apiSaveUser: apiSaveUser,
    apiSetUserStatus: apiSetUserStatus,
    apiSaveRolePermissions: apiSaveRolePermissions,
    apiUpdateOwnProfile: apiUpdateOwnProfile,
    apiSettings: apiSettings,
    apiSaveSettings: apiSaveSettings,
    apiSaveMasterData: apiSaveMasterData,
    apiDeleteMasterData: apiDeleteMasterData,
    apiAuditLog: apiAuditLog,
    apiSaveAssignment: apiSaveAssignment,
    apiRemoveAssignment: apiRemoveAssignment,
    apiCalendarForEvent: apiCalendarForEvent,
    apiResendConfirmation: apiResendConfirmation,
    apiSendReminder: apiSendReminder,
    apiEmailLog: apiEmailLog,
    apiResendAll: apiResendAll,
    apiSignOut: apiSignOut
  };
}

/* ------------------------------------------------------------ public entry */

function publicCall(fnName, payload) {
  try {
    var endpoints = publicEndpoints_();
    if (!Object.prototype.hasOwnProperty.call(endpoints, String(fnName))) {
      throw new AppError_('Unknown endpoint.', 'UNKNOWN_ENDPOINT');
    }
    var fn = endpoints[String(fnName)];
    if (typeof fn !== 'function') throw new AppError_('Unknown endpoint.', 'UNKNOWN_ENDPOINT');
    return fn(payload || {});
  } catch (err) {
    return fail_(err);
  }
}

function publicEndpoints_() {
  return {
    publicBootstrap: publicBootstrap,
    publicEvent: publicEvent,
    publicRegister: publicRegister,
    publicConfirmation: publicConfirmation,
    publicEmailCopy: publicEmailCopy,
    publicIcs: publicIcs,
    publicResource: publicResource,
    publicSignInStart: publicSignInStart,
    publicSignInVerify: publicSignInVerify
  };
}

/* --------------------------------------------------------------- handlers */

function apiSession() {
  var session = getSession_();
  var settings = getSettings_();
  return ok_({
    authenticated: true,
    user: {
      userID: session.userID,
      fullName: session.fullName,
      email: session.email,
      role: session.role,
      faculty: session.faculty,
      authMethod: session.authMethod,
      capabilities: session.capabilities
    },
    navigation: Perm.navigationFor(session),
    branding: publicBranding_(),
    revision: getRevision_(),
    serverTime: nowIso_(),
    timezone: CONFIG.TIMEZONE,
    externalSignInEnabled: externalStaffSignInEnabled_(),
    isGlobal: Perm.isGlobal(session)
  });
}

function apiSignOut() {
  var token = String(__REQUEST_TOKEN || '');
  if (token) revokeExternalToken_(token);
  return ok_({ signedOut: true });
}

function apiDashboard(payload) {
  var session = requireCapability_('dashboard.view');
  return ok_(dashboard_(session, payload || {}));
}

function apiListEvents(payload) {
  var session = requireCapability_('event.view');
  return ok_(listEvents_(session, payload || {}));
}

function apiGetEvent(payload) {
  var session = requireCapability_('event.view');
  return ok_(getEvent_(session, (payload && payload.eventID) || ''));
}

function apiSaveEvent(payload) {
  var session = getSession_();
  return ok_(saveEvent_(session, payload));
}

function apiPublishEvent(payload) {
  var session = getSession_();
  return ok_(publishEvent_(session, payload));
}

function apiSetEventStatus(payload) {
  var session = getSession_();
  return ok_(setEventStatus_(session, payload));
}

function apiArchiveEvent(payload) {
  var session = getSession_();
  return ok_(archiveEvent_(session, payload));
}

function apiRestoreEvent(payload) {
  var session = getSession_();
  return ok_(restoreEvent_(session, payload));
}

function apiDeleteEvent(payload) {
  var session = getSession_();
  return ok_(deleteEvent_(session, payload));
}

function apiDuplicateEvent(payload) {
  var session = getSession_();
  return ok_(duplicateEvent_(session, payload));
}

function apiSaveField(payload) {
  var session = getSession_();
  return ok_(saveField_(session, payload));
}

function apiDeleteField(payload) {
  var session = getSession_();
  return ok_(deleteField_(session, payload));
}

function apiReorderFields(payload) {
  var session = getSession_();
  return ok_(reorderFields_(session, payload));
}

function apiListParticipants(payload) {
  var session = getSession_();
  return ok_(listParticipants_(session, payload));
}

function apiUpdateRegistration(payload) {
  var session = getSession_();
  return ok_(updateRegistration_(session, payload));
}

function apiCancelRegistration(payload) {
  var session = getSession_();
  return ok_(cancelRegistration_(session, payload));
}

function apiRestoreRegistration(payload) {
  var session = getSession_();
  return ok_(restoreRegistration_(session, payload));
}

function apiAddRegistration(payload) {
  var session = getSession_();
  return ok_(addManualRegistration_(session, payload));
}

function apiRecordAttendance(payload) {
  var session = getSession_();
  return ok_(recordAttendance_(session, payload));
}

function apiAttendance(payload) {
  var session = getSession_();
  return ok_(attendanceSheet_(session, payload));
}

function apiListResources(payload) {
  var session = getSession_();
  return ok_(listResources_(session, (payload && payload.eventID) || ''));
}

function apiUploadResource(payload, blob) {
  try {
    var session = getSession_();
    var fileBlob = normaliseUploadValue_(blob);
    if (!fileBlob && payload && payload.dataUrl) {
      fileBlob = dataUrlToBlob_(payload.dataUrl, payload.fileName, payload.mimeType);
    }
    return ok_(uploadResource_(session, payload, fileBlob));
  } catch (err) {
    return fail_(err);
  }
}

function apiUpdateResource(payload) {
  var session = getSession_();
  return ok_(updateResource_(session, payload));
}

function apiDeleteResource(payload) {
  var session = getSession_();
  return ok_(deleteResource_(session, payload));
}

/** Accepts a Blob or a form object whose named file input is a Blob. */
function normaliseUploadValue_(value) {
  if (!value) return null;
  if (typeof value.getBytes === 'function') return value;
  if (typeof value !== 'object') return null;
  var keys = Object.keys(value);
  for (var i = 0; i < keys.length; i += 1) {
    var item = value[keys[i]];
    if (item && typeof item.getBytes === 'function') return item;
  }
  return null;
}

function apiResourcePayload(payload) {
  return ok_(resourcePayload_(payload));
}

function apiEventReport(payload) {
  var session = getSession_();
  return ok_(eventReport_(session, (payload && payload.eventID) || ''));
}

function apiExportParticipants(payload) {
  var session = getSession_();
  return ok_(exportParticipants_(session, payload));
}

function apiExportSummary(payload) {
  var session = getSession_();
  return ok_(exportSummary_(session, (payload && payload.eventID) || ''));
}

function apiListUsers() {
  var session = getSession_();
  var data = listUsers_(session);
  return ok_({
    users: data.users,
    roles: data.roles,
    assignments: data.assignments,
    permissionCatalog: listPermissionCatalog_(),
    assignableRoles: Perm.assignableRoles(session)
  });
}

function apiSaveUser(payload) {
  var session = getSession_();
  return ok_(saveUser_(session, payload));
}

function apiSetUserStatus(payload) {
  var session = getSession_();
  return ok_(setUserStatus_(session, payload));
}

function apiSaveRolePermissions(payload) {
  var session = getSession_();
  return ok_(saveRolePermissions_(session, payload));
}

function apiUpdateOwnProfile(payload) {
  var session = getSession_();
  return ok_(updateOwnProfile_(session, payload));
}

function apiSettings() {
  var session = getSession_();
  return ok_(getSettingsAdmin_(session));
}

function apiSaveSettings(payload) {
  var session = getSession_();
  return ok_(saveSettings_(session, payload));
}

function apiSaveMasterData(payload) {
  var session = getSession_();
  return ok_(saveMasterData_(session, payload));
}

function apiDeleteMasterData(payload) {
  var session = getSession_();
  return ok_(deleteMasterData_(session, payload));
}

function apiAuditLog(payload) {
  Perm.assertCapability(getSession_(), 'audit.view');
  var opts = payload || {};
  return ok_({
    entries: readAuditTail_(Math.min(toInt_(opts.limit, 100), 200), {
      action: opts.action,
      entityType: opts.entityType,
      actor: opts.actor,
      search: opts.search
    })
  });
}

function apiSaveAssignment(payload) {
  var session = getSession_();
  return ok_(saveEventAssignment_(session, payload));
}

function apiRemoveAssignment(payload) {
  var session = getSession_();
  return ok_(removeEventAssignment_(session, payload));
}

function apiCalendarForEvent(payload) {
  var session = getSession_();
  return ok_(calendarUrlForEvent_(session, (payload && payload.eventID) || ''));
}

function apiResendConfirmation(payload) {
  var session = requireCapability_('notification.send');
  var registrationID = String((payload && payload.registrationID) || '');
  var record = getRecord_('registrations', registrationID);
  if (!record) throw new AppError_('Registration not found.', 'NOT_FOUND');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, record.EventID, 'notification.send')) {
    throw new AppError_('Your role cannot email participants for this event.', 'FORBIDDEN');
  }
  var token = newToken_();
  updateRecord_('registrations', registrationID, {
    ConfirmationTokenHash: sha256_(token),
    TokenExpiresAt: tokenExpiry_(),
    UpdatedAt: nowIso_()
  });
  var event = mapById_(context.events, 'EventID')[String(record.EventID)];
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(record.EventID)]);
  var stored = Email.sendRegistrationConfirmation({
    registrationID: registrationID,
    referenceNo: record.ReferenceNo,
    status: record.Status,
    event: event,
    language: assertLanguage_(record.PreferredLanguage || 'en'),
    settings: settings,
    fullName: record.FullName,
    email: record.Email,
    token: token,
    sentBy: session.userID
  });
  audit_(session, 'EMAIL_RESEND', 'REGISTRATION', registrationID, null, { status: stored.status });
  return ok_({ sent: stored.status === 'SENT', status: stored.status });
}

function apiSendReminder(payload) {
  var session = requireCapability_('notification.send');
  return ok_(Email.sendReminder(session, payload || {}));
}

function apiEmailLog(payload) {
  var session = requireCapability_('notification.send');
  var opts = payload || {};
  var rows = readTable_('emailLog').sort(function (a, b) {
    return String(a.Timestamp || '') > String(b.Timestamp || '') ? -1 : 1;
  });
  if (opts.eventID) {
    rows = rows.filter(function (row) { return String(row.EventID) === String(opts.eventID); });
  }
  var context = loadEventContext_();
  var visible = Perm.visibleEventIDs(session, context);
  rows = rows.filter(function (row) { return !row.EventID || visible[row.EventID]; });
  return ok_({
    entries: rows.slice(0, Math.min(toInt_(opts.limit, 40), 100)),
    quota: Email.quotaStatus()
  });
}

/**
 * Re-sends a confirmation to every confirmed participant of one event.
 * Capped at 50 messages per run so a single request cannot exhaust the daily
 * quota or hit the six-minute execution limit.
 */
function apiResendAll(payload) {
  var session = requireCapability_('notification.send');
  var eventID = String((payload && payload.eventID) || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'notification.send')) {
    throw new AppError_('Your role cannot email participants for this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  var settings = serialiseEventSettings_(settingsIndex_(context)[eventID]);

  var participants = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === eventID && String(row.Status).toUpperCase() === 'CONFIRMED';
  }).slice(0, 50);

  var sent = 0;
  var failed = 0;
  participants.forEach(function (record) {
    var token = newToken_();
    updateRecord_('registrations', record.RegistrationID, {
      ConfirmationTokenHash: sha256_(token),
      TokenExpiresAt: tokenExpiry_(),
      UpdatedAt: nowIso_()
    });
    try {
      var result = Email.sendRegistrationConfirmation({
        registrationID: record.RegistrationID,
        referenceNo: record.ReferenceNo,
        status: record.Status,
        event: event,
        language: assertLanguage_(record.PreferredLanguage || 'en'),
        settings: settings,
        fullName: record.FullName,
        email: record.Email,
        token: token,
        sentBy: session.userID
      });
      if (result && result.status === 'SENT') sent += 1;
      else failed += 1;
    } catch (err) {
      failed += 1;
    }
  });

  audit_(session, 'EMAIL_RESEND_ALL', 'EVENT', eventID, null, { sent: sent, failed: failed });
  return ok_({ sent: sent, failed: failed, attempted: participants.length, cappedAt: 50 });
}

/* ---------------------------------------------------------------- public */

function publicBootstrap() {
  return ok_({
    branding: publicBranding_(),
    languages: CONFIG.LANGUAGES,
    externalSignInEnabled: externalStaffSignInEnabled_(),
    serverTime: nowIso_(),
    timezone: CONFIG.TIMEZONE
  });
}

function publicEvent(payload) {
  return ok_(publicEvent_((payload && payload.slug) || '', (payload && payload.lang) || ''));
}

function publicRegister(payload) {
  return ok_(registerPublic_(payload));
}

function publicConfirmation(payload) {
  return ok_(confirmationByToken_((payload && payload.token) || ''));
}

function publicEmailCopy(payload) {
  return ok_(requestEmailCopy_((payload && payload.token) || ''));
}

function publicIcs(payload) {
  return ok_(eventIcsByToken_((payload && payload.token) || ''));
}

function publicResource(payload) {
  return ok_(resourcePayload_(payload));
}

function publicSignInStart(payload) {
  var email = assertEmail_((payload && payload.email) || '', 'Email address');
  if (!externalStaffSignInEnabled_()) {
    return ok_({ sent: false, reason: 'DISABLED' });
  }
  signInRateLimit_(email);
  var user = signInEligible_(email);
  if (user) {
    var code = String(Math.floor(100000 + Math.random() * 900000));
    PropertiesService.getScriptProperties().setProperty(
      SIGN_IN.CODE_PREFIX + sha256_(email),
      JSON.stringify({
        h: sha256_(email + '|' + code),
        x: Date.now() + SIGN_IN.CODE_TTL_MS,
        a: 0
      })
    );
    try {
      sendSignInCode_(user, code);
    } catch (mailError) {
      PropertiesService.getScriptProperties().deleteProperty(SIGN_IN.CODE_PREFIX + sha256_(email));
      throw new AppError_('The sign-in email could not be sent. Contact the PPS office.', 'MAIL_FAILED');
    }
    audit_({ userID: email, email: email }, 'AUTH_CODE_SENT', 'USER', email, null, null);
  }
  return ok_({ sent: true });
}

function publicSignInVerify(payload) {
  var email = assertEmail_((payload && payload.email) || '', 'Email address');
  var code = String((payload && payload.code) || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(code)) throw new AppError_('Enter the six-digit code from the email.', 'INVALID_CODE');
  if (!externalStaffSignInEnabled_()) throw new AppError_('External staff sign-in is not enabled.', 'DISABLED');

  var key = SIGN_IN.CODE_PREFIX + sha256_(email);
  var raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) throw new AppError_('That code has expired. Request a new one.', 'EXPIRED');
  var record = parseJsonSafe_(raw, null);
  if (!record || !record.x || record.x < Date.now()) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    throw new AppError_('That code has expired. Request a new one.', 'EXPIRED');
  }
  record.a = Number(record.a || 0) + 1;
  if (record.a > SIGN_IN.CODE_MAX_ATTEMPTS) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    throw new AppError_('Too many attempts for this code. Request a new one.', 'TOO_MANY_ATTEMPTS');
  }
  if (record.h !== sha256_(email + '|' + code)) {
    PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(record));
    throw new AppError_('That code is not correct.', 'INVALID_CODE');
  }
  PropertiesService.getScriptProperties().deleteProperty(key);

  var user = signInEligible_(email);
  if (!user) throw new AppError_('That address is not registered for this portal.', 'NOT_REGISTERED');
  var token = mintExternalToken_(email);
  audit_({ userID: user.UserID, email: email }, 'AUTH_SIGNIN', 'USER', user.UserID, null, { method: 'EMAIL_CODE' });
  return ok_({ token: token });
}

/* ---------------------------------------------------------------- helpers */

function dataUrlToBlob_(dataUrl, fileName, mimeType) {
  var text = String(dataUrl || '');
  var match = text.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
  if (!match) throw new AppError_('The uploaded file could not be read.', 'VALIDATION');
  var type = mimeType || match[1] || 'application/octet-stream';
  var encoded = match[3] || '';
  var bytes = match[2] ? Utilities.base64Decode(encoded) : Utilities.newBlob(decodeURIComponent(encoded)).getBytes();
  return Utilities.newBlob(bytes, type, String(fileName || 'upload'));
}
