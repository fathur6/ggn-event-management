/**
 * Util.gs — validation, sanitisation and formatting helpers shared by services.
 * Every value that reaches the database passes through this file first.
 */

var MAX_TEXT = 20000;

function assertText_(value, label, maxLength, required) {
  var text = String(value === null || value === undefined ? '' : value).replace(/\u0000/g, '').trim();
  if (required && !text) {
    throw new AppError_(label + ' is required.', 'VALIDATION', { field: label });
  }
  if (maxLength && text.length > maxLength) {
    throw new AppError_(label + ' must be ' + maxLength + ' characters or fewer.', 'VALIDATION', { field: label });
  }
  return text;
}

function assertMultiline_(value, label, maxLength, required) {
  var text = String(value === null || value === undefined ? '' : value)
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (required && !text) {
    throw new AppError_(label + ' is required.', 'VALIDATION', { field: label });
  }
  if (maxLength && text.length > maxLength) {
    throw new AppError_(label + ' must be ' + maxLength + ' characters or fewer.', 'VALIDATION', { field: label });
  }
  return text;
}

function assertEmail_(value, label) {
  var text = normaliseEmail_(assertText_(value, label || 'Email address', 254, true));
  var valid = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(text);
  if (!valid) {
    throw new AppError_('Enter a valid email address.', 'VALIDATION', { field: label || 'Email address' });
  }
  return text;
}

function assertPhone_(value, label, required) {
  var text = assertText_(value, label || 'Telephone number', 32, required);
  if (!text) return '';
  var digits = text.replace(/[^0-9]/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new AppError_('Enter a valid telephone number.', 'VALIDATION', { field: label || 'Telephone number' });
  }
  return text;
}

function assertEnum_(value, allowed, label) {
  var text = String(value === null || value === undefined ? '' : value).trim().toUpperCase();
  if (allowed.indexOf(text) === -1) {
    throw new AppError_(label + ' has an unsupported value.', 'VALIDATION', { field: label });
  }
  return text;
}

function assertIsoDate_(value, label, required) {
  var text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) {
    if (required) throw new AppError_(label + ' is required.', 'VALIDATION', { field: label });
    return '';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new AppError_(label + ' must use the format YYYY-MM-DD.', 'VALIDATION', { field: label });
  }
  var parts = text.split('-');
  var probe = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (probe.getUTCFullYear() !== Number(parts[0]) ||
      probe.getUTCMonth() !== Number(parts[1]) - 1 ||
      probe.getUTCDate() !== Number(parts[2])) {
    throw new AppError_(label + ' is not a real calendar date.', 'VALIDATION', { field: label });
  }
  return text;
}

function assertTime_(value, label, required) {
  var text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) {
    if (required) throw new AppError_(label + ' is required.', 'VALIDATION', { field: label });
    return '';
  }
  var match = text.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) {
    throw new AppError_(label + ' must use the 24-hour format HH:MM.', 'VALIDATION', { field: label });
  }
  return text;
}

function assertDateTime_(value, label, required) {
  var text = String(value === null || value === undefined ? '' : value).trim().replace(' ', 'T');
  if (!text) {
    if (required) throw new AppError_(label + ' is required.', 'VALIDATION', { field: label });
    return '';
  }
  var match = text.match(/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
  if (!match) {
    throw new AppError_(label + ' must be a valid date and time.', 'VALIDATION', { field: label });
  }
  assertIsoDate_(match[1], label, true);
  return match[1] + 'T' + match[2] + ':' + match[3] + ':' + (match[4] || '00');
}

/**
 * Sheets turns "09:00" into a time value, which reads back as a Date on
 * 1899-12-30. This reduces any of those shapes to HH:mm.
 */
function normaliseTime_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, CONFIG.TIMEZONE, 'HH:mm');
  }
  var text = String(value).trim();
  var iso = text.match(/T(\d{2}:\d{2})/);
  if (iso) return iso[1];
  var plain = text.match(/^(\d{2}:\d{2})/);
  if (plain) return plain[1];
  var loose = text.match(/(\d{1,2}):(\d{2})/);
  if (loose) return ('0' + loose[1]).slice(-2) + ':' + loose[2];
  return '';
}

function assertInteger_(value, label, options) {
  var opts = options || {};
  var n = Number(value);
  if (value === '' || value === null || value === undefined || !isFinite(n)) {
    if (opts.required) throw new AppError_(label + ' must be a number.', 'VALIDATION', { field: label });
    return opts.fallback === undefined ? null : opts.fallback;
  }
  n = Math.round(n);
  if (opts.min !== undefined && n < opts.min) {
    throw new AppError_(label + ' must be at least ' + opts.min + '.', 'VALIDATION', { field: label });
  }
  if (opts.max !== undefined && n > opts.max) {
    throw new AppError_(label + ' must be at most ' + opts.max + '.', 'VALIDATION', { field: label });
  }
  return n;
}

function assertUrl_(value, label, required, options) {
  var opts = options || {};
  var text = assertText_(value, label, 2048, required);
  if (!text) return '';
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(text)) {
    throw new AppError_(label + ' must start with http:// or https://.', 'VALIDATION', { field: label });
  }
  if (opts.hosts) {
    var host = text.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
    var allowed = opts.hosts.some(function (candidate) { return host === candidate || host.slice(-(candidate.length + 1)) === '.' + candidate; });
    if (!allowed) {
      throw new AppError_(label + ' must link to an approved service.', 'VALIDATION', { field: label });
    }
  }
  return text;
}

function assertLanguage_(value) {
  var lang = String(value || '').trim().toLowerCase();
  return CONFIG.LANGUAGES.indexOf(lang) === -1 ? systemDefaultLanguage_() : lang;
}

function assertStringList_(value, label, maxItems) {
  var list = value;
  if (typeof list === 'string') {
    list = list.split(',').map(function (item) { return item.trim(); }).filter(function (item) { return !!item; });
  }
  if (!Array.isArray(list)) return [];
  return list
    .map(function (item) { return String(item).trim(); })
    .filter(function (item) { return !!item; })
    .slice(0, maxItems || 40);
}

function escapeHtml_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function plainText_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseJsonSafe_(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch (err) { return fallback; }
}

function maskName_(name) {
  var text = String(name || '').trim();
  if (!text) return '';
  return text.split(/\s+/).map(function (part, index) {
    if (index === 0) return part;
    return part.charAt(0).toUpperCase() + '.';
  }).join(' ');
}

function maskEmail_(email) {
  var text = String(email || '');
  var at = text.indexOf('@');
  if (at < 1) return '';
  var local = text.slice(0, at);
  var visible = local.slice(0, 1);
  return visible + new Array(Math.max(local.length - 1, 2)).join('*') + text.slice(at);
}

/**
 * Accepts a Drive folder URL (…/folders/<id>, ?id=<id>, open?id=<id>) or a bare
 * id and returns the id. Returns '' when nothing usable is present.
 */
function extractDriveFolderId_(value) {
  var text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return '';
  var patterns = [
    /\/folders\/([a-zA-Z0-9_-]{10,})/,
    /[?&]id=([a-zA-Z0-9_-]{10,})/,
    /^([a-zA-Z0-9_-]{10,})$/
  ];
  for (var i = 0; i < patterns.length; i += 1) {
    var match = text.match(patterns[i]);
    if (match) return match[1];
  }
  return '';
}

function formatPhone_(phone) {
  var text = String(phone || '').replace(/[^0-9+]/g, '');
  return text;
}

function truncate_(value, length) {
  var text = String(value === null || value === undefined ? '' : value);
  return text.length > length ? text.slice(0, length - 1) + '…' : text;
}

function ok_(data) {
  return { ok: true, data: data === undefined ? null : data };
}

function fail_(err) {
  return {
    ok: false,
    error: {
      code: errorCode_(err),
      message: String(err && err.message ? err.message : err),
      details: (err && err.details) || null
    }
  };
}
