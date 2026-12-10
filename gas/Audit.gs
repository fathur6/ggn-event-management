/**
 * Audit.gs — privacy-aware audit trail.
 *
 * What is recorded: who did what, to which entity, and when.
 * What is deliberately not recorded: participant answers, contact details and
 * any credential. For participant-scoped entities only the *names* of changed
 * fields are stored, which is enough to investigate a correction without
 * duplicating personal data into a second table.
 */

var AUDIT_PRIVATE_ENTITIES = ['REGISTRATION', 'ATTENDANCE', 'PARTICIPANT'];

function audit_(session, action, entityType, entityID, previous, next) {
  try {
    var actorID = (session && (session.userID || session.email)) || 'SYSTEM';
    var actorEmail = (session && session.email) || '';
    var detail = '';
    if (AUDIT_PRIVATE_ENTITIES.indexOf(String(entityType).toUpperCase()) !== -1) {
      var changed = changedFieldNames_(previous, next);
      detail = changed.length ? JSON.stringify({ fields: changed }) : '';
    } else {
      detail = JSON.stringify({
        before: summarise_(previous),
        after: summarise_(next)
      }).slice(0, 4000);
    }

    insertRecord_('auditLog', {
      LogID: newId_('AUD'),
      Timestamp: nowIso_(),
      ActorID: String(actorID).slice(0, 120),
      ActorEmail: String(actorEmail).slice(0, 200),
      Action: String(action || '').slice(0, 80),
      EntityType: String(entityType || '').slice(0, 40),
      EntityID: String(entityID === null || entityID === undefined ? '' : entityID).slice(0, 120),
      Detail: detail
    });
  } catch (err) {
    // Auditing must never break the operation it describes.
    console.warn('Audit write failed: ' + (err && err.message ? err.message : err));
  }
}

function changedFieldNames_(previous, next) {
  var before = previous || {};
  var after = next || {};
  var keys = {};
  Object.keys(before).forEach(function (key) { keys[key] = true; });
  Object.keys(after).forEach(function (key) { keys[key] = true; });
  return Object.keys(keys).filter(function (key) {
    if (key === '__row') return false;
    return String(before[key] === null || before[key] === undefined ? '' : before[key]) !==
      String(after[key] === null || after[key] === undefined ? '' : after[key]);
  }).sort();
}

var AUDIT_REDACT_KEYS = ['password', 'token', 'secret', 'confirmationtokenhash', 'idempotencykey'];

function summarise_(value) {
  if (!value || typeof value !== 'object') return value === undefined ? null : value;
  var out = {};
  Object.keys(value).forEach(function (key) {
    if (key === '__row') return;
    if (AUDIT_REDACT_KEYS.indexOf(String(key).toLowerCase()) !== -1) return;
    var item = value[key];
    if (item === undefined) return;
    out[key] = typeof item === 'string' ? item.slice(0, 300) : item;
  });
  return out;
}

function readAuditTail_(limit, filters) {
  var sheet = getSheet_('auditLog', false);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var take = Math.min(limit || 100, lastRow - 1);
  var startRow = lastRow - take + 1;
  var width = Math.max(sheet.getLastColumn(), CONFIG.SCHEMAS.auditLog.length);
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0]
    .map(function (h) { return String(h || '').trim(); });
  var columns = columnIndex_(headers);
  var values = sheet.getRange(startRow, 1, take, width).getValues();
  var rows = values.map(function (raw) {
    var record = {};
    Object.keys(columns).forEach(function (header) {
      record[header] = normaliseCell_('auditLog', header, raw[columns[header]]);
    });
    return record;
  }).filter(function (row) { return !!row.LogID; });

  var opts = filters || {};
  if (opts.action) {
    rows = rows.filter(function (row) { return String(row.Action) === String(opts.action); });
  }
  if (opts.entityType) {
    rows = rows.filter(function (row) { return String(row.EntityType) === String(opts.entityType); });
  }
  if (opts.actor) {
    var needle = String(opts.actor).toLowerCase();
    rows = rows.filter(function (row) {
      return String(row.ActorEmail || '').toLowerCase().indexOf(needle) !== -1 ||
        String(row.ActorID || '').toLowerCase().indexOf(needle) !== -1;
    });
  }
  if (opts.search) {
    var term = String(opts.search).toLowerCase();
    rows = rows.filter(function (row) {
      return JSON.stringify(row).toLowerCase().indexOf(term) !== -1;
    });
  }
  return rows.reverse().slice(0, limit || 100);
}
