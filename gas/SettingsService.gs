/**
 * SettingsService.gs — self-service configuration.
 *
 * Everything an administrator needs for a new semester is editable here:
 * branding, default language, lookup values, mail templates' plain settings and
 * the Drive folder. Sensitive switches that change the security posture
 * (SPREADSHEET_ID, EXTERNAL_STAFF_SIGNIN, OWNER_VIEWER_EMAIL) deliberately stay
 * in Script Properties and are shown read-only.
 */

var SETTINGS_EDITABLE = [
  'SystemName', 'OrganisationName', 'OrganisationShort', 'SupportEmail',
  'SupportPhone', 'WebsiteUrl', 'DefaultLanguage', 'TimeZone',
  'DefaultEventCapacity', 'DefaultWaitingList', 'DefaultConfirmationEmail',
  'DefaultCalendarEnabled', 'DefaultAttendanceEnabled',
  'DefaultShowParticipantNames', 'DefaultShowRemainingSeats',
  'RegistrationLinkBase', 'DriveFolderId', 'BrandPrimary', 'BrandAccent'
];

var SETTING_VALIDATORS = {
  SystemName: function (value) { return assertText_(value, 'Application name', 80, true); },
  OrganisationName: function (value) { return assertText_(value, 'Organisation name', 160, true); },
  OrganisationShort: function (value) { return assertText_(value, 'Organisation short name', 60, true); },
  SupportEmail: function (value) { return assertEmail_(value, 'Support email'); },
  SupportPhone: function (value) { return assertPhone_(value, 'Support telephone', false); },
  WebsiteUrl: function (value) { return assertUrl_(value, 'Website URL', false) || ''; },
  DefaultLanguage: function (value) { return assertLanguage_(value); },
  TimeZone: function (value) {
    var text = assertText_(value, 'Time zone', 60, true);
    if (text !== CONFIG.TIMEZONE) {
      throw new AppError_(
        'The application currently supports ' + CONFIG.TIMEZONE + ' only. Change CONFIG.TIMEZONE in the source and redeploy for another zone.',
        'VALIDATION'
      );
    }
    return text;
  },
  DefaultEventCapacity: function (value) { return String(assertInteger_(value, 'Default capacity', { required: true, min: 1, max: 100000 })); },
  DefaultWaitingList: boolSetting_,
  DefaultConfirmationEmail: boolSetting_,
  DefaultCalendarEnabled: boolSetting_,
  DefaultAttendanceEnabled: boolSetting_,
  DefaultShowParticipantNames: boolSetting_,
  DefaultShowRemainingSeats: boolSetting_,
  RegistrationLinkBase: function (value) { return assertUrl_(value, 'Registration link base', false) || ''; },
  DriveFolderId: function (value) {
    var text = assertText_(value, 'Drive folder', 400, false);
    if (!text) return '';
    var id = extractDriveFolderId_(text);
    if (!id) {
      throw new AppError_('Paste the Drive folder link or its folder ID.', 'VALIDATION', { field: 'DriveFolderId' });
    }
    try {
      return DriveApp.getFolderById(id).getId();
    } catch (err) {
      var owner = '';
      try { owner = String(Session.getEffectiveUser().getEmail() || ''); } catch (e) { owner = ''; }
      throw new AppError_(
        'The application cannot open that folder. Share it (Editor access) with ' +
        (owner ? owner : 'the account that runs this deployment') + ' and try again.',
        'VALIDATION',
        { field: 'DriveFolderId' }
      );
    }
  },
  BrandPrimary: colourSetting_,
  BrandAccent: colourSetting_
};

function boolSetting_(value) {
  return isTrue_(value) ? 'true' : 'false';
}

function colourSetting_(value) {
  var text = assertText_(value, 'Colour', 20, true);
  if (!/^#[0-9a-fA-F]{6}$/.test(text)) {
    throw new AppError_('Colours must use the format #RRGGBB.', 'VALIDATION');
  }
  return text.toLowerCase();
}

function getSettingsAdmin_(session) {
  Perm.assertCapability(session, 'settings.manage');
  var settings = getSettings_();
  var editable = {};
  SETTINGS_EDITABLE.forEach(function (key) { editable[key] = settings[key]; });
  var masterData = readTable_('masterData').sort(function (a, b) {
    if (a.Category !== b.Category) return String(a.Category).localeCompare(String(b.Category));
    return Number(a.SortOrder) - Number(b.SortOrder);
  }).map(function (row) {
    return {
      masterID: row.MasterID,
      category: row.Category,
      code: row.Code,
      labelEN: row.LabelEN,
      labelMY: row.LabelMY,
      sortOrder: Number(row.SortOrder) || 0,
      active: row.Active === null || row.Active === undefined ? true : isTrue_(row.Active)
    };
  });

  return {
    settings: editable,
    masterData: masterData,
    readOnly: {
      spreadsheetId: getProp_('SPREADSHEET_ID'),
      driveFolderId: getProp_('DRIVE_FOLDER_ID'),
      driveFolderName: effectiveDriveFolderName_(),
      effectiveUser: (function () {
        try { return String(Session.getEffectiveUser().getEmail() || ''); } catch (err) { return ''; }
      })(),
      systemDefaultLanguage: systemDefaultLanguage_(),
      externalStaffSignIn: externalStaffSignInEnabled_(),
      ownerViewerConfigured: !!ownerViewerEmail_(),
      timezone: CONFIG.TIMEZONE,
      version: CONFIG.VERSION,
      schemaVersion: readSchemaVersion_()
    },
    mail: Email.quotaStatus()
  };
}

function saveSettings_(session, payload) {
  Perm.assertCapability(session, 'settings.manage');
  var patch = payload || {};
  var keys = Object.keys(patch).filter(function (key) {
    return SETTINGS_EDITABLE.indexOf(key) !== -1;
  });
  if (!keys.length) throw new AppError_('No recognised settings were supplied.', 'VALIDATION');

  var updates = {};
  keys.forEach(function (key) {
    updates[key] = SETTING_VALIDATORS[key](patch[key]);
  });

  keys.forEach(function (key) { setSetting_(key, updates[key], session.userID); });
  audit_(session, 'SETTINGS_UPDATE', 'SETTINGS', 'GLOBAL', null, updates);
  invalidateCache_('settings');
  bumpRevision_(session.userID);
  return getSettingsAdmin_(session);
}

function saveMasterData_(session, payload) {
  Perm.assertCapability(session, 'settings.manage');
  var input = payload || {};
  var masterID = String(input.masterID || '');
  var category = assertEnum_(
    input.category,
    ['EVENT_TYPE', 'PARTICIPANT_CATEGORY', 'FACULTY', 'TARGET_GROUP'],
    'List'
  );
  var code = assertText_(input.code, 'Code', 40, true).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  if (!/^[A-Z0-9_]{2,40}$/.test(code)) {
    throw new AppError_('Codes may contain uppercase letters, numbers and underscores.', 'VALIDATION', { field: 'code' });
  }
  var existing = masterID ? getRecord_('masterData', masterID) : null;
  if (masterID && !existing) throw new AppError_('List item not found.', 'NOT_FOUND');

  var clash = readTable_('masterData').filter(function (row) {
    return String(row.Category) === category && String(row.Code) === code &&
      String(row.MasterID) !== masterID;
  })[0];
  if (clash) throw new AppError_('That code already exists in this list.', 'DUPLICATE');

  var record = {
    Category: category,
    Code: code,
    LabelEN: assertText_(input.labelEN, 'English label', 120, true),
    LabelMY: assertText_(input.labelMY || input.labelEN, 'Bahasa Melayu label', 120, true),
    SortOrder: assertInteger_(input.sortOrder, 'Sort order', { min: 0, max: 999, fallback: 99 }),
    Active: input.active === undefined ? true : isTrue_(input.active),
    UpdatedAt: nowIso_()
  };

  if (existing) {
    updateRecord_('masterData', masterID, record);
  } else {
    record.MasterID = newId_('MD');
    insertRecord_('masterData', record);
  }
  audit_(session, 'MASTERDATA_SAVE', 'SETTINGS', category + ':' + code, null, record);
  bumpRevision_(session.userID);
  return { masterID: existing ? masterID : record.MasterID, saved: true };
}

function deleteMasterData_(session, payload) {
  Perm.assertCapability(session, 'settings.manage');
  var masterID = String((payload && payload.masterID) || '');
  var existing = getRecord_('masterData', masterID);
  if (!existing) throw new AppError_('List item not found.', 'NOT_FOUND');

  var inUse = false;
  if (String(existing.Category) === 'EVENT_TYPE') {
    inUse = readTable_('events').some(function (event) { return String(event.EventType) === String(existing.Code); });
  } else if (String(existing.Category) === 'PARTICIPANT_CATEGORY') {
    inUse = readTable_('registrations').some(function (row) { return String(row.Category) === String(existing.Code); });
  } else if (String(existing.Category) === 'FACULTY') {
    inUse = readTable_('registrations').some(function (row) { return String(row.Faculty) === String(existing.Code); });
  }

  if (inUse) {
    updateRecord_('masterData', masterID, { Active: false, UpdatedAt: nowIso_() });
    audit_(session, 'MASTERDATA_DEACTIVATE', 'SETTINGS', masterID, null, { code: existing.Code });
    return { deactivated: true };
  }
  deleteRecord_('masterData', masterID);
  audit_(session, 'MASTERDATA_DELETE', 'SETTINGS', masterID, null, { code: existing.Code });
  bumpRevision_(session.userID);
  return { deleted: true };
}

/** Name of the folder uploads actually land in, or '' when none is usable. */
function effectiveDriveFolderName_() {
  var id = getDriveFolderId_() ||
    extractDriveFolderId_(String(getSetting_('DriveFolderId', '') || ''));
  if (!id) return '';
  try {
    return DriveApp.getFolderById(id).getName();
  } catch (err) {
    return 'INACCESSIBLE';
  }
}

function publicBranding_() {
  var settings = getSettings_();
  return {
    systemName: settings.SystemName,
    organisation: settings.OrganisationName,
    organisationShort: settings.OrganisationShort,
    supportEmail: settings.SupportEmail,
    website: settings.WebsiteUrl,
    defaultLanguage: systemDefaultLanguage_(),
    primary: settings.BrandPrimary,
    accent: settings.BrandAccent,
    version: CONFIG.VERSION
  };
}
