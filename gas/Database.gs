/**
 * Database.gs — defensive data access over Google Sheets.
 *
 * Rules enforced here so services never have to think about them:
 *  - Columns are resolved by header name, never by index.
 *  - Reads are cached for one execution only (no stale data across requests).
 *  - Writes run inside a script lock and invalidate the affected cache.
 *  - Values beginning with a formula character are neutralised before writing.
 *  - Rows without an identity value are ignored, so spacer rows are harmless.
 */

var __DB_CACHE = {};

function withLock_(fn, timeoutMs) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(timeoutMs || 25000);
    if (!acquired) {
      throw new AppError_(
        'The system is busy handling another update. Please try again in a moment.',
        'BUSY'
      );
    }
    return fn();
  } finally {
    if (acquired) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

function withUserLock_(keyPrefix, fn) {
  var lock = LockService.getUserLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(10000);
    if (!acquired) {
      throw new AppError_('Too many requests at once. Please retry.', 'BUSY');
    }
    return fn();
  } finally {
    if (acquired) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

function sheetName_(key) {
  var name = CONFIG.SHEETS[key];
  if (!name) throw new AppError_('Unknown collection: ' + key, 'UNKNOWN_COLLECTION');
  return name;
}

function getSheet_(key, createIfMissing) {
  var ss = getSpreadsheet_();
  var name = sheetName_(key);
  var sheet = ss.getSheetByName(name);
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet(name);
    var headers = CONFIG.SCHEMAS[key];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  if (!sheet) {
    throw new AppError_(
      'Worksheet "' + name + '" is missing. An administrator must run the database setup from the Apps Script editor.',
      'SCHEMA_MISSING'
    );
  }
  return sheet;
}

function safeCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return isFinite(value) ? value : '';
  if (typeof value === 'boolean') return value;
  var text = String(value).replace(/\u0000/g, '');
  // Spreadsheet formula injection guard.
  if (/^[=+@\t\r]/.test(text)) text = "'" + text;
  return text;
}

function columnIndex_(headers) {
  var map = {};
  for (var i = 0; i < headers.length; i += 1) {
    var header = String(headers[i] === null || headers[i] === undefined ? '' : headers[i]).trim();
    if (!header) continue;
    if (map[header] === undefined) map[header] = i;
  }
  return map;
}

function normaliseCell_(key, header, value) {
  var datetimeCols = (CONFIG.DATETIME_COLUMNS[key] || []);
  var dateCols = (CONFIG.DATE_COLUMNS[key] || []);
  var numberCols = (CONFIG.NUMBER_COLUMNS[key] || []);
  var booleanCols = (CONFIG.BOOLEAN_COLUMNS[key] || []);
  var timeCols = (CONFIG.TIME_COLUMNS[key] || []);

  if (value === null || value === undefined || value === '') {
    if (booleanCols.indexOf(header) !== -1) return false;
    return null;
  }
  if (timeCols.indexOf(header) !== -1) return normaliseTime_(value) || null;
  if (datetimeCols.indexOf(header) !== -1) return isoDateTime_(value) || null;
  if (dateCols.indexOf(header) !== -1) return isoDate_(value) || null;
  if (numberCols.indexOf(header) !== -1) {
    var n = Number(value);
    return isFinite(n) ? n : null;
  }
  if (booleanCols.indexOf(header) !== -1) return isTrue_(value);
  if (Object.prototype.toString.call(value) === '[object Date]') return isoDateTime_(value);
  if (typeof value === 'string' && value.charAt(0) === "'") return value.slice(1);
  return value;
}

function readTable_(key, options) {
  var opts = options || {};
  if (!opts.noCache && __DB_CACHE[key]) return __DB_CACHE[key];

  var sheet = getSheet_(key, false);
  var lastRow = sheet.getLastRow();
  var schema = CONFIG.SCHEMAS[key];
  if (lastRow < 2) {
    __DB_CACHE[key] = [];
    return [];
  }

  var lastColumn = Math.max(sheet.getLastColumn(), schema.length);
  var values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  var headers = values[0];
  var columns = columnIndex_(headers);
  var idColumn = CONFIG.ID_COLUMNS[key];
  var rows = [];

  for (var r = 1; r < values.length; r += 1) {
    var raw = values[r];
    var hasData = false;
    for (var c = 0; c < raw.length; c += 1) {
      if (raw[c] !== '' && raw[c] !== null && raw[c] !== undefined) { hasData = true; break; }
    }
    if (!hasData) continue;

    var record = { __row: r + 1 };
    Object.keys(columns).forEach(function (header) {
      record[header] = normaliseCell_(key, header, raw[columns[header]]);
    });
    if (!record[idColumn]) continue;
    rows.push(record);
  }

  __DB_CACHE[key] = rows;
  return rows;
}

function invalidateCache_(key) {
  if (key) delete __DB_CACHE[key];
  else __DB_CACHE = {};
}

function readAllTables_() {
  var out = {};
  Object.keys(CONFIG.SHEETS).forEach(function (key) {
    out[key] = readTable_(key);
  });
  return out;
}

function mapById_(rows, field) {
  var out = {};
  (rows || []).forEach(function (row) { out[String(row[field])] = row; });
  return out;
}

function groupBy_(rows, field) {
  var out = {};
  (rows || []).forEach(function (row) {
    var key = String(row[field] === null || row[field] === undefined ? '' : row[field]);
    if (!out[key]) out[key] = [];
    out[key].push(row);
  });
  return out;
}

function getRecord_(key, idValue) {
  var idColumn = CONFIG.ID_COLUMNS[key];
  var rows = readTable_(key);
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i][idColumn]) === String(idValue)) return rows[i];
  }
  return null;
}

function findRecord_(key, field, value) {
  var rows = readTable_(key);
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i][field]) === String(value)) return rows[i];
  }
  return null;
}

function writableColumns_(key, sheet) {
  var width = sheet.getLastColumn();
  var headers = width ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  var columns = {};
  var schema = CONFIG.SCHEMAS[key];
  headers.forEach(function (label, index) {
    var header = String(label === null || label === undefined ? '' : label).trim();
    if (schema.indexOf(header) === -1) return;
    if (columns[header] !== undefined) {
      throw new AppError_('Worksheet "' + sheet.getName() + '" has a duplicate column: ' + header, 'SCHEMA_DUPLICATE');
    }
    columns[header] = index;
  });
  var missing = schema.filter(function (header) { return columns[header] === undefined; });
  if (missing.length) {
    throw new AppError_(
      'Worksheet "' + sheet.getName() + '" is missing columns: ' + missing.join(', ') +
      '. Run the database migration from the Apps Script editor.',
      'SCHEMA_INCOMPLETE'
    );
  }
  return columns;
}

function insertRecord_(key, record) {
  var sheet = getSheet_(key, true);
  var columns = writableColumns_(key, sheet);
  var width = sheet.getLastColumn();
  var row = new Array(width).fill('');
  Object.keys(columns).forEach(function (header) {
    row[columns[header]] = safeCell_(record[header]);
  });
  sheet.appendRow(row);
  invalidateCache_(key);
  return record;
}

function insertRecords_(key, records) {
  if (!records || !records.length) return [];
  var sheet = getSheet_(key, true);
  var columns = writableColumns_(key, sheet);
  var width = sheet.getLastColumn();
  var rows = records.map(function (record) {
    var row = new Array(width).fill('');
    Object.keys(columns).forEach(function (header) {
      row[columns[header]] = safeCell_(record[header]);
    });
    return row;
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, width).setValues(rows);
  invalidateCache_(key);
  return records;
}

function rowIndexOf_(key, idValue) {
  var idColumn = CONFIG.ID_COLUMNS[key];
  var rows = readTable_(key, { noCache: true });
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i][idColumn]) === String(idValue)) return rows[i].__row;
  }
  return -1;
}

function updateRecord_(key, idValue, changes) {
  var sheet = getSheet_(key, true);
  var columns = writableColumns_(key, sheet);
  var rowIndex = rowIndexOf_(key, idValue);
  if (rowIndex === -1) throw new AppError_('Record not found: ' + idValue, 'NOT_FOUND');

  var fields = Object.keys(changes)
    .filter(function (header) { return columns[header] !== undefined; })
    .sort(function (a, b) { return columns[a] - columns[b]; });

  var runStart = -1;
  var run = [];
  function flush() {
    if (run.length) {
      sheet.getRange(rowIndex, runStart + 1, 1, run.length).setValues([run]);
    }
    run = [];
  }

  fields.forEach(function (header) {
    var index = columns[header];
    if (runStart === -1 || index !== runStart + run.length) {
      flush();
      runStart = index;
    }
    run.push(safeCell_(changes[header]));
  });
  flush();

  invalidateCache_(key);
  return getRecord_(key, idValue);
}

function deleteRecord_(key, idValue) {
  var sheet = getSheet_(key, true);
  writableColumns_(key, sheet);
  var rowIndex = rowIndexOf_(key, idValue);
  if (rowIndex === -1) return false;
  sheet.deleteRow(rowIndex);
  invalidateCache_(key);
  return true;
}

function countRecords_(key, predicate) {
  var rows = readTable_(key);
  if (!predicate) return rows.length;
  return rows.filter(predicate).length;
}

/* ------------------------------------------------------------ revision/KV */

function getSettings_() {
  var rows = readTable_('settings');
  var out = {};
  rows.forEach(function (row) {
    var value = row.SettingValue;
    if (value === null || value === undefined || value === '') return;
    out[row.SettingKey] = value;
  });
  Object.keys(CONFIG.DEFAULT_SETTINGS).forEach(function (key) {
    if (out[key] === undefined) out[key] = CONFIG.DEFAULT_SETTINGS[key];
  });
  // Script Properties win for deployment-specific values.
  if (getProp_('SYSTEM_DEFAULT_LANG')) out.DefaultLanguage = systemDefaultLanguage_();
  if (getProp_('DRIVE_FOLDER_ID')) out.DriveFolderId = getProp_('DRIVE_FOLDER_ID');
  if (getProp_('SUPPORT_EMAIL')) out.SupportEmail = getProp_('SUPPORT_EMAIL');
  return out;
}

function getSetting_(key, fallback) {
  var settings = getSettings_();
  var value = settings[key];
  return value === undefined || value === '' ? (fallback === undefined ? null : fallback) : value;
}

function setSetting_(key, value, actorID) {
  var existing = getRecord_('settings', key);
  var row = {
    SettingKey: key,
    SettingValue: value,
    Description: existing ? existing.Description : '',
    UpdatedBy: actorID || 'SYSTEM',
    UpdatedAt: nowIso_()
  };
  if (existing) updateRecord_('settings', key, row);
  else insertRecord_('settings', row);
  return row;
}

function getRevision_() {
  var row = getRecord_('settings', CONFIG.REVISION_KEY);
  return row ? Number(row.SettingValue) || 0 : 0;
}

function bumpRevision_(actorID) {
  var current = getRevision_();
  setSetting_(CONFIG.REVISION_KEY, current + 1, actorID);
  return current + 1;
}

function nowMs_() {
  return new Date().getTime();
}
