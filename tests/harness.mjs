/**
 * harness.mjs — a small in-memory Google Apps Script environment.
 *
 * It implements only the surface this module actually touches, which keeps the
 * tests honest about what is exercised (sheets, properties, locks, mail, drive,
 * session, caching) without pretending to be a full Apps Script emulator.
 */
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'gas');
const FILE_ORDER = [
  'Config.gs', 'Util.gs', 'Database.gs', 'Audit.gs', 'Permissions.gs', 'Auth.gs',
  'Migration.gs', 'EventService.gs', 'RegistrationService.gs', 'ResourceService.gs', 'CalendarService.gs',
  'EmailService.gs', 'ReportingService.gs', 'UserService.gs', 'SettingsService.gs',
  'Api.gs', 'Code.js'
];

/* ---------------------------------------------------------------- sheets */

class Sheet {
  constructor(name) {
    this.name = name;
    this.rows = [];
    this.frozenRows = 0;
  }
  getName() { return this.name; }
  setFrozenRows(count) { this.frozenRows = count; }
  getLastRow() {
    let last = 0;
    this.rows.forEach((row, index) => {
      if (row && row.some(cell => cell !== '' && cell !== null && cell !== undefined)) last = index + 1;
    });
    return last;
  }
  getLastColumn() {
    let last = 0;
    this.rows.forEach(row => {
      if (!row) return;
      for (let i = row.length - 1; i >= 0; i -= 1) {
        if (row[i] !== '' && row[i] !== null && row[i] !== undefined) { last = Math.max(last, i + 1); break; }
      }
    });
    return last;
  }
  getMaxRows() { return Math.max(this.rows.length, 1000); }
  getMaxColumns() { return Math.max(this.getLastColumn(), 20); }
  deleteColumns() {}
  getRange(row, column, numRows = 1, numColumns = 1) {
    const sheet = this;
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r += 1) {
          const source = sheet.rows[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numColumns; c += 1) line.push(source[column - 1 + c] === undefined ? '' : source[column - 1 + c]);
          out.push(line);
        }
        return out;
      },
      setValues(values) {
        values.forEach((line, r) => {
          const target = row - 1 + r;
          while (sheet.rows.length <= target) sheet.rows.push([]);
          const targetRow = sheet.rows[target];
          line.forEach((value, c) => {
            const index = column - 1 + c;
            while (targetRow.length <= index) targetRow.push('');
            targetRow[index] = value;
          });
        });
        return this;
      },
      setFontWeight() { return this; },
      setNumberFormat() { return this; }
    };
  }
  appendRow(values) { this.rows.push(values.slice()); }
  deleteRow(index) { this.rows.splice(index - 1, 1); }
}

class Workbook {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.sheets = new Map();
    this.timeZone = 'Asia/Kuala_Lumpur';
  }
  getId() { return this.id; }
  getName() { return this.name; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
  getSpreadsheetTimeZone() { return this.timeZone; }
  getSheets() { return Array.from(this.sheets.values()); }
  getSheetByName(name) { return this.sheets.get(name) || null; }
  insertSheet(name) {
    const sheet = new Sheet(name);
    this.sheets.set(name, sheet);
    return sheet;
  }
}

/* ------------------------------------------------------------- utilities */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function pad(value, length = 2) { return String(value).padStart(length, '0'); }

function formatDate(date, timeZone, pattern) {
  const offsetMinutes = timeZone === 'UTC' ? 0 : 8 * 60;
  const shifted = new Date(date.getTime() + offsetMinutes * 60000);
  const tokens = {
    yyyy: String(shifted.getUTCFullYear()),
    yy: pad(shifted.getUTCFullYear() % 100),
    MMMM: MONTHS[shifted.getUTCMonth()],
    MM: pad(shifted.getUTCMonth() + 1),
    dd: pad(shifted.getUTCDate()),
    d: String(shifted.getUTCDate()),
    HH: pad(shifted.getUTCHours()),
    mm: pad(shifted.getUTCMinutes()),
    ss: pad(shifted.getUTCSeconds())
  };
  return pattern.replace(/'([^']*)'|yyyy|yy|MMMM|MM|dd|d|HH|mm|ss/g, (match, literal) => {
    if (literal !== undefined) return literal;
    return tokens[match];
  });
}

function makeBlob(bytes, type, name) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  return {
    getBytes: () => Array.from(buffer),
    getContentType: () => type || 'application/octet-stream',
    getName: () => name || 'file',
    setName(newName) { name = newName; return this; }
  };
}

/* ------------------------------------------------------------- harness */

export function createHarness(options = {}) {
  const workbook = new Workbook(options.spreadsheetId || 'TEST-SPREADSHEET', 'GGN Test Workbook');
  const properties = new Map(Object.entries(options.properties || {}));
  const cache = new Map();
  const mails = [];
  const driveFiles = new Map();
  const state = {
    activeEmail: options.activeEmail || 'admin@unisza.edu.my',
    effectiveEmail: options.effectiveEmail || 'deployer@unisza.edu.my',
    mailQuota: options.mailQuota === undefined ? 500 : options.mailQuota,
    mailShouldFail: false,
    lockBusy: false,
    webAppUrl: 'https://script.google.com/macros/s/TEST/exec'
  };

  let lockHeld = false;
  const lockService = {
    getScriptLock: () => ({
      tryLock() { if (lockHeld) return false; lockHeld = true; return true; },
      releaseLock() { lockHeld = false; }
    }),
    getUserLock: () => ({
      tryLock() { if (lockHeld) return false; lockHeld = true; return true; },
      releaseLock() { lockHeld = false; }
    })
  };

  const context = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Set,
    Map,
    Error,
    Promise,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      openById(id) {
        if (id !== workbook.getId()) throw new Error('Spreadsheet not found: ' + id);
        return workbook;
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => (properties.has(key) ? properties.get(key) : null),
        setProperty: (key, value) => { properties.set(key, String(value)); },
        getProperties: () => Object.fromEntries(properties),
        deleteProperty: key => { properties.delete(key); }
      })
    },
    LockService: lockService,
    CacheService: {
      getScriptCache: () => ({
        get: key => (cache.has(key) ? cache.get(key) : null),
        put: (key, value) => { cache.set(key, String(value)); },
        remove: key => { cache.delete(key); }
      })
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => state.activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => state.effectiveEmail })
    },
    MailApp: {
      sendEmail(message) {
        if (state.mailShouldFail) throw new Error('Mail service unavailable');
        mails.push(message);
      },
      getRemainingDailyQuota: () => state.mailQuota
    },
    DriveApp: {
      getFolderById(id) {
        if (!driveFiles.has('folder:' + id)) throw new Error('Folder not found');
        return driveFiles.get('folder:' + id);
      },
      createFolder(name) {
        const id = 'folder-' + crypto.randomUUID().slice(0, 8);
        const folder = makeFolder(id, name);
        driveFiles.set('folder:' + id, folder);
        return folder;
      },
      getFileById(id) {
        const file = driveFiles.get('file:' + id);
        if (!file) throw new Error('File not found');
        return file;
      },
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      Permission: { VIEW: 'VIEW', NONE: 'NONE' }
    },
    ScriptApp: {
      getService: () => ({ getUrl: () => state.webAppUrl })
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate,
      computeDigest: (algorithm, value) => {
        const digest = crypto.createHash('sha256').update(String(value)).digest();
        return Array.from(digest).map(byte => (byte > 127 ? byte - 256 : byte));
      },
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      base64Decode: text => Array.from(Buffer.from(String(text), 'base64')),
      newBlob: (bytes, type, name) => makeBlob(bytes, type, name),
      DigestAlgorithm: { SHA_256: 'SHA_256' }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: text => ({ text, setMimeType() { return this; } })
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ getContent: () => '' }),
      createTemplateFromFile: () => ({ evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) })
    }
  };

  function makeFolder(id, name) {
    const children = [];
    return {
      getId: () => id,
      getName: () => name,
      getFoldersByName(label) {
        const matches = children.filter(child => child.type === 'folder' && child.name === label);
        let index = 0;
        return { hasNext: () => index < matches.length, next: () => matches[index++] };
      },
      createFolder(label) {
        const child = makeFolder('folder-' + crypto.randomUUID().slice(0, 8), label);
        driveFiles.set('folder:' + child.getId(), child);
        children.push({ type: 'folder', name: label });
        return child;
      },
      createFile(blob) {
        const fileId = 'file-' + crypto.randomUUID().slice(0, 8);
        const file = {
          getId: () => fileId,
          getName: () => blob.getName(),
          getSize: () => blob.getBytes().length,
          getBlob: () => blob,
          setSharing: () => {},
          setTrashed: () => {},
          getParents: () => ({ hasNext: () => false, next: () => null }),
          getDateCreated: () => new Date()
        };
        driveFiles.set('file:' + fileId, file);
        return file;
      },
      getFiles() {
        let index = 0;
        const list = children.filter(child => child.type === 'file');
        return { hasNext: () => index < list.length, next: () => list[index++] };
      }
    };
  }

  const sandbox = vm.createContext(context);

  for (const file of FILE_ORDER) {
    const source = readFileSync(join(GAS_DIR, file), 'utf8');
    vm.runInContext(source, sandbox, { filename: file });
  }

  // Default configuration used by every test unless overridden.
  if (!properties.has('SPREADSHEET_ID')) properties.set('SPREADSHEET_ID', workbook.getId());

  return {
    sandbox,
    workbook,
    properties,
    mails,
    driveFiles,
    state,
    run(code, filename = 'inline') {
      return vm.runInContext(code, sandbox, { filename });
    },
    call(name, ...args) {
      const fn = sandbox[name];
      if (typeof fn !== 'function') throw new Error('Function not found in sandbox: ' + name);
      return fn(...args);
    },
    sheet(name) {
      const sheet = workbook.getSheetByName(name);
      if (!sheet) throw new Error('Sheet not found: ' + name);
      return sheet;
    },
    rows(name) {
      const sheet = workbook.getSheetByName(name);
      if (!sheet) return [];
      return sheet.rows.filter(row => row && row.some(cell => cell !== '' && cell !== null && cell !== undefined));
    }
  };
}
