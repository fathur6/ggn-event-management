/**
 * Migration.gs — versioned, idempotent schema setup.
 *
 * Guarantees:
 *  - Existing worksheets, columns and rows are never deleted, renamed or reordered.
 *  - Missing worksheets are created with their canonical headers.
 *  - Missing columns are appended to the right of existing data.
 *  - Unrelated worksheets are reported and left untouched.
 *  - Running setup repeatedly is a no-op once the schema is current.
 *
 * Entry points (run from the Apps Script editor, never from the browser):
 *   initializeDatabase()          create/repair the schema and seed defaults
 *   setupInitialAdministrator()   appoint the first Super Administrator
 *   getDatabaseStatus()           read-only diagnostics for the operator
 */

var MIGRATIONS = [
  {
    version: '1.0.0',
    description: 'Initial GGN Event Management schema, roles, permissions, master data and settings.',
    run: function (context) {
      migrateSchema_(context);
      seedPermissions_(context);
      seedRoles_(context);
      seedMasterData_(context);
      seedSettings_(context);
    }
  }
];

function initializeDatabase() {
  var actor = 'SYSTEM';
  try {
    actor = String(Session.getEffectiveUser().getEmail() || 'SYSTEM');
  } catch (err) {
    actor = 'SYSTEM';
  }

  var report = {
    startedAt: nowIso_(),
    actor: actor,
    backupFile: null,
    applied: [],
    skipped: [],
    warnings: [],
    created: [],
    addedColumns: [],
    seeded: {}
  };

  var ss = getSpreadsheet_();
  var existingSheets = ss.getSheets().map(function (sheet) { return sheet.getName(); });
  var hasSchemaSheet = existingSheets.indexOf(CONFIG.SHEETS.schemaVersion) !== -1;
  var hasData = ss.getSheets().some(function (sheet) {
    return sheet.getLastRow() > 1;
  });

  if (hasSchemaSheet) {
    report.backupFile = backupWorkbook_('pre-migration');
  } else if (hasData) {
    // The workbook already contains unrelated records; keep a copy before we
    // add anything to it.
    report.backupFile = backupWorkbook_('initial-setup');
  }

  var context = {
    actor: actor,
    report: report
  };

  var current = readSchemaVersion_();
  MIGRATIONS.forEach(function (migration) {
    if (compareVersions_(migration.version, current) <= 0) {
      report.skipped.push(migration.version);
      return;
    }
    migration.run(context);
    writeSchemaVersion_(migration.version, actor, migration.description);
    report.applied.push(migration.version);
  });

  if (report.applied.length) {
    bumpRevision_(actor);
  }

  report.finishedAt = nowIso_();
  report.schemaVersion = readSchemaVersion_();
  report.superAdministrators = readTable_('users', { noCache: true })
    .filter(function (user) {
      return String(user.Role) === 'SUPER_ADMIN' && String(user.Status || 'ACTIVE').toUpperCase() === 'ACTIVE';
    })
    .map(function (user) { return user.Email; });
  report.sheets = getSpreadsheet_().getSheets().map(function (sheet) { return sheet.getName(); });
  return report;
}

function readSchemaVersion_() {
  try {
    var rows = readTable_('schemaVersion', { noCache: true });
    var best = '0.0.0';
    rows.forEach(function (row) {
      var version = String(row.Version || '');
      if (compareVersions_(version, best) > 0) best = version;
    });
    return best;
  } catch (err) {
    return '0.0.0';
  }
}

function compareVersions_(a, b) {
  var pa = String(a || '0').split('.').map(function (part) { return Number(part) || 0; });
  var pb = String(b || '0').split('.').map(function (part) { return Number(part) || 0; });
  for (var i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    var left = pa[i] || 0;
    var right = pb[i] || 0;
    if (left > right) return 1;
    if (left < right) return -1;
  }
  return 0;
}

function writeSchemaVersion_(version, actor, notes) {
  var existing = getRecord_('schemaVersion', version);
  var row = {
    Version: version,
    AppliedAt: nowIso_(),
    AppliedBy: actor,
    Notes: notes || ''
  };
  if (existing) updateRecord_('schemaVersion', version, row);
  else insertRecord_('schemaVersion', row);
}

function backupWorkbook_(reason) {
  var id = getProp_('SPREADSHEET_ID');
  if (!id) return null;
  try {
    var file = DriveApp.getFileById(id);
    var stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd-HHmm');
    var copy = file.makeCopy('GGN Events backup ' + stamp + ' (' + reason + ')');
    pruneBackups_(file);
    return { id: copy.getId(), name: copy.getName() };
  } catch (err) {
    return { error: String(err && err.message ? err.message : err) };
  }
}

/**
 * Keeps the five newest automatic backups that this module created. Files the
 * operator made by hand are never touched.
 */
function pruneBackups_(sourceFile) {
  try {
    var prefix = 'GGN Events backup ';
    var parents = sourceFile.getParents();
    if (!parents.hasNext()) return;
    var folder = parents.next();
    var files = folder.getFiles();
    var made = [];
    while (files.hasNext()) {
      var candidate = files.next();
      if (candidate.getName().indexOf(prefix) === 0 && candidate.getId() !== sourceFile.getId()) {
        made.push(candidate);
      }
    }
    made.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
    made.slice(5).forEach(function (file) {
      try { file.setTrashed(true); } catch (ignore) {}
    });
  } catch (err) {
    // Backup pruning is best-effort and must never block a migration.
  }
}

function migrateSchema_(context) {
  var ss = getSpreadsheet_();
  var report = context.report;
  var known = {};
  Object.keys(CONFIG.SHEETS).forEach(function (key) { known[CONFIG.SHEETS[key]] = true; });

  ss.getSheets().forEach(function (sheet) {
    var name = sheet.getName();
    if (!known[name]) {
      report.warnings.push('Worksheet "' + name + '" is not part of this module and was left untouched.');
    }
  });

  Object.keys(CONFIG.SHEETS).forEach(function (key) {
    var name = CONFIG.SHEETS[key];
    var schema = CONFIG.SCHEMAS[key];
    var sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, schema.length).setValues([schema]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, schema.length).setFontWeight('bold');
      report.created.push(name);
    } else {
      var lastColumn = sheet.getLastColumn();
      var headers = lastColumn > 0
        ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function (h) { return String(h || '').trim(); })
        : [];
      if (!headers.length) {
        sheet.getRange(1, 1, 1, schema.length).setValues([schema]);
        sheet.setFrozenRows(1);
        report.addedColumns.push(name + ' (header row initialised)');
      } else {
        var missing = schema.filter(function (header) { return headers.indexOf(header) === -1; });
        if (missing.length) {
          sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
          report.addedColumns.push(name + ': ' + missing.join(', '));
        }
        var duplicates = headers.filter(function (header, index) {
          return header && headers.indexOf(header) !== index;
        });
        if (duplicates.length) {
          report.warnings.push(name + ' has duplicate headers: ' + duplicates.join(', '));
        }
      }
    }

    var width = Math.max(sheet.getLastColumn(), 1);
    sheet.getRange(1, 1, 1, width).setFontWeight('bold');
    sheet.setFrozenRows(1);

    // Keep ISO date/datetime columns as plain text so Sheets cannot reinterpret
    // them in the viewer's timezone.
    var textCols = (CONFIG.DATETIME_COLUMNS[key] || [])
      .concat(CONFIG.DATE_COLUMNS[key] || [])
      .concat(CONFIG.TIME_COLUMNS[key] || []);
    if (textCols.length) {
      var currentHeaders = sheet.getRange(1, 1, 1, width).getValues()[0]
        .map(function (h) { return String(h || '').trim(); });
      textCols.forEach(function (header) {
        var index = currentHeaders.indexOf(header);
        if (index === -1) return;
        sheet.getRange(2, index + 1, Math.max(sheet.getMaxRows() - 1, 1), 1).setNumberFormat('@');
      });
    }

    if (sheet.getMaxColumns() > Math.max(schema.length, sheet.getLastColumn())) {
      // Leave extra (human-added) columns alone; only remove trailing empties
      // Sheets added automatically.
      var extra = sheet.getMaxColumns();
      if (sheet.getLastColumn() < schema.length && extra > schema.length) {
        try { sheet.deleteColumns(schema.length + 1, extra - schema.length); } catch (ignore) {}
      }
    }
  });
}

function seedPermissions_(context) {
  var existing = readTable_('permissions');
  var byKey = mapById_(existing, 'PermissionKey');
  var added = 0;
  CONFIG.PERMISSIONS.forEach(function (permission) {
    if (byKey[permission.key]) return;
    insertRecord_('permissions', {
      PermissionKey: permission.key,
      Category: permission.category,
      NameEN: permission.en,
      NameMY: permission.my
    });
    added += 1;
  });
  invalidateCache_('permissions');
  context.report.seeded.permissions = added;
}

function seedRoles_(context) {
  var existing = readTable_('roles');
  var byKey = mapById_(existing, 'RoleKey');
  var added = 0;
  CONFIG.ROLES.forEach(function (roleKey) {
    if (!byKey[roleKey]) {
      var labels = CONFIG.ROLE_LABELS[roleKey];
      insertRecord_('roles', {
        RoleKey: roleKey,
        NameEN: labels.en,
        NameMY: labels.my,
        DescriptionEN: '',
        DescriptionMY: '',
        IsSystem: true,
        Status: 'ACTIVE',
        UpdatedAt: nowIso_()
      });
      added += 1;
    }
  });
  invalidateCache_('roles');

  var links = readTable_('rolePermissions', { noCache: true });
  var linkKeys = {};
  links.forEach(function (link) { linkKeys[link.RoleKey + '|' + link.PermissionKey] = true; });

  var linkCount = 0;
  CONFIG.ROLES.forEach(function (roleKey) {
    (CONFIG.ROLE_CAPABILITIES[roleKey] || []).forEach(function (permission) {
      if (linkKeys[roleKey + '|' + permission]) return;
      insertRecord_('rolePermissions', {
        RolePermissionID: newId_('RP'),
        RoleKey: roleKey,
        PermissionKey: permission
      });
      linkCount += 1;
    });
  });
  invalidateCache_('rolePermissions');
  context.report.seeded.roles = added;
  context.report.seeded.rolePermissions = linkCount;
}

var MASTER_DATA_SEED = {
  EVENT_TYPE: [
    ['WORKSHOP', 'Workshop', 'Bengkel'],
    ['SEMINAR', 'Seminar', 'Seminar'],
    ['WEBINAR', 'Webinar', 'Webinar'],
    ['TRAINING', 'Training', 'Latihan'],
    ['BRIEFING', 'Briefing', 'Taklimat'],
    ['ACADEMIC_PROGRAMME', 'Academic programme', 'Program akademik'],
    ['CONFERENCE', 'Conference', 'Persidangan'],
    ['OTHER', 'Other', 'Lain-lain']
  ],
  PARTICIPANT_CATEGORY: [
    ['POSTGRADUATE_STUDENT', 'Postgraduate student', 'Pelajar pascasiswazah'],
    ['ACADEMIC_STAFF', 'Academic staff', 'Kakitangan akademik'],
    ['ADMIN_STAFF', 'Administrative staff', 'Kakitangan pentadbiran'],
    ['RESEARCHER', 'Researcher', 'Penyelidik'],
    ['SUPERVISOR', 'Supervisor', 'Penyelia'],
    ['EXTERNAL_PARTICIPANT', 'External participant', 'Peserta luar'],
    ['OTHER', 'Other', 'Lain-lain']
  ],
  FACULTY: [
    ['FPKI', 'Faculty of Contemporary Islamic Studies', 'Fakulti Pengajian Kontemporari Islam'],
    ['FBK', 'Faculty of Languages and Communication', 'Fakulti Bahasa dan Komunikasi'],
    ['FIK', 'Faculty of Informatics and Computing', 'Fakulti Informatik dan Komputeran'],
    ['FEP', 'Faculty of Business and Economics', 'Fakulti Ekonomi dan Pengurusan'],
    ['FPER', 'Faculty of Medicine', 'Fakulti Perubatan'],
    ['FSK', 'Faculty of Health Sciences', 'Fakulti Sains Kesihatan'],
    ['FBIM', 'Faculty of Bioresources and Food Industry', 'Fakulti Biosumber dan Industri Makanan'],
    ['FSTM', 'Faculty of Marine Science and Technology', 'Fakulti Sains dan Teknologi Marin'],
    ['FUHA', 'Faculty of Law and International Relations', 'Fakulti Undang-undang dan Hubungan Antarabangsa'],
    ['FRIT', 'Faculty of Innovative Design and Technology', 'Fakulti Reka Bentuk Inovasi dan Teknologi'],
    ['PPS', 'Graduate School', 'Pusat Pengajian Siswazah'],
    ['OTHER', 'Other / external institution', 'Lain-lain / institusi luar']
  ],
  TARGET_GROUP: [
    ['POSTGRADUATE', 'Postgraduate students', 'Pelajar pascasiswazah'],
    ['SUPERVISOR', 'Supervisors', 'Penyelia'],
    ['ACADEMIC', 'Academic staff', 'Kakitangan akademik'],
    ['ADMIN', 'Administrative staff', 'Kakitangan pentadbiran'],
    ['EXTERNAL', 'External participants', 'Peserta luar']
  ]
};

function seedMasterData_(context) {
  var existing = readTable_('masterData');
  var seen = {};
  existing.forEach(function (row) { seen[row.Category + '|' + row.Code] = true; });
  var added = 0;
  Object.keys(MASTER_DATA_SEED).forEach(function (category) {
    MASTER_DATA_SEED[category].forEach(function (entry, index) {
      if (seen[category + '|' + entry[0]]) return;
      insertRecord_('masterData', {
        MasterID: newId_('MD'),
        Category: category,
        Code: entry[0],
        LabelEN: entry[1],
        LabelMY: entry[2],
        SortOrder: index + 1,
        Active: true,
        UpdatedAt: nowIso_()
      });
      added += 1;
    });
  });
  invalidateCache_('masterData');
  context.report.seeded.masterData = added;
}

function seedSettings_(context) {
  var existing = readTable_('settings');
  var seen = {};
  existing.forEach(function (row) { seen[row.SettingKey] = true; });
  var added = 0;
  Object.keys(CONFIG.DEFAULT_SETTINGS).forEach(function (key) {
    if (seen[key]) return;
    insertRecord_('settings', {
      SettingKey: key,
      SettingValue: CONFIG.DEFAULT_SETTINGS[key],
      Description: 'Default value created during initial setup.',
      UpdatedBy: 'SYSTEM',
      UpdatedAt: nowIso_()
    });
    added += 1;
  });
  invalidateCache_('settings');
  context.report.seeded.settings = added;
}

/**
 * Appoints the first Super Administrator. Refuses to run once an active Super
 * Administrator exists, so it cannot be used to re-open a closed installation.
 */
function setupInitialAdministrator(email, fullName) {
  initializeDatabase();

  var users = readTable_('users', { noCache: true });
  var activeSuper = users.filter(function (user) {
    return String(user.Role) === 'SUPER_ADMIN' && String(user.Status || '').toUpperCase() === 'ACTIVE';
  });
  if (activeSuper.length) {
    return {
      ok: false,
      alreadyConfigured: true,
      message: 'An active Super Administrator already exists: ' + activeSuper[0].Email
    };
  }

  // The Apps Script editor's Run button cannot pass arguments, so the address
  // may also come from a Script Property. Order: argument → property → the
  // account running the editor.
  var target = String(email || '').trim().toLowerCase();
  if (!target) target = String(getProp_('BOOTSTRAP_ADMIN_EMAIL') || '').trim().toLowerCase();
  if (!target) {
    try { target = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase(); } catch (err) { target = ''; }
  }
  if (!target) {
    throw new AppError_(
      'Set BOOTSTRAP_ADMIN_EMAIL in Script Properties, or call setupInitialAdministrator("you@unisza.edu.my").',
      'EMAIL_REQUIRED'
    );
  }

  var existing = findRecord_('users', 'Email', target);
  if (existing) {
    updateRecord_('users', existing.UserID, {
      Role: 'SUPER_ADMIN',
      Status: 'ACTIVE',
      UpdatedAt: nowIso_()
    });
    return { ok: true, updated: true, email: target, userID: existing.UserID };
  }

  var user = {
    UserID: newId_('USR'),
    FullName: String(fullName || getProp_('BOOTSTRAP_ADMIN_NAME') || target.split('@')[0]),
    Email: target,
    Role: 'SUPER_ADMIN',
    Faculty: 'PPS',
    Phone: '',
    Status: 'ACTIVE',
    AuthMethod: 'GOOGLE',
    LastLogin: '',
    CreatedBy: 'SYSTEM',
    CreatedAt: nowIso_(),
    UpdatedAt: nowIso_()
  };
  insertRecord_('users', user);
  audit_({ userID: 'SYSTEM', email: 'SYSTEM' }, 'USER_BOOTSTRAP', 'USER', user.UserID, null, {
    role: 'SUPER_ADMIN'
  });
  var result = { ok: true, created: true, email: target, userID: user.UserID };
  if (ownerViewerEmail_() === target) {
    result.warning =
      'This address is also OWNER_VIEWER_EMAIL, so the portal will refuse it. ' +
      'Appoint a different administrator, or change OWNER_VIEWER_EMAIL.';
  }
  return result;
}

function getDatabaseStatus() {
  var ss = getSpreadsheet_();
  var status = {
    spreadsheetId: getProp_('SPREADSHEET_ID'),
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    schemaVersion: readSchemaVersion_(),
    expectedSchemaVersion: CONFIG.SCHEMA_VERSION,
    timezone: ss.getSpreadsheetTimeZone(),
    appTimezone: CONFIG.TIMEZONE,
    sheets: {},
    missingSheets: [],
    incompleteSheets: [],
    totals: {},
    activeUsers: 0,
    superAdministrators: []
  };

  Object.keys(CONFIG.SHEETS).forEach(function (key) {
    var name = CONFIG.SHEETS[key];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      status.missingSheets.push(name);
      return;
    }
    var headers = sheet.getLastColumn()
      ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h || '').trim(); })
      : [];
    var missing = CONFIG.SCHEMAS[key].filter(function (header) { return headers.indexOf(header) === -1; });
    if (missing.length) status.incompleteSheets.push({ sheet: name, missing: missing });
    var rows = Math.max(sheet.getLastRow() - 1, 0);
    status.sheets[name] = { rows: rows, columns: headers.length };
    status.totals[key] = rows;
  });

  var users = readTable_('users').filter(function (user) { return String(user.Status || '').toUpperCase() === 'ACTIVE'; });
  status.activeUsers = users.length;
  status.superAdministrators = users
    .filter(function (user) { return String(user.Role) === 'SUPER_ADMIN'; })
    .map(function (user) { return user.Email; });

  status.drive = { configured: !!getDriveFolderId_(), folderId: getDriveFolderId_() };
  status.properties = {
    systemDefaultLanguage: systemDefaultLanguage_(),
    externalStaffSignIn: externalStaffSignInEnabled_(),
    ownerViewerEmailConfigured: !!ownerViewerEmail_(),
    supportEmail: supportEmail_()
  };
  return status;
}
