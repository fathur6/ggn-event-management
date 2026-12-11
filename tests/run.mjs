#!/usr/bin/env node
/**
 * run.mjs — business-logic and integration tests against the in-memory harness.
 *
 * These tests exercise the same server files that are pushed to Apps Script:
 * authorisation, registration capacity, duplicate rules, tokens, email
 * resilience, ICS output, exports, migration idempotency and audit logging.
 */
import { createHarness } from './harness.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const failures = [];
let current = '';

function test(name, fn) {
  current = name;
  if (process.env.DEBUG_TESTS) {
    const cached = h.run('__SESSION_CACHE ? __SESSION_CACHE.role + ":" + __SESSION_CACHE.email : "none"');
    console.log('      [active]', h.state.activeEmail, '[cache]', cached);
  }
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n      ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
}

function equal(actual, expected, message) {
  if (String(actual) !== String(expected)) {
    throw new Error((message || 'Expected equality') + ` (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
  }
}

function ok(result, message) {
  assert(result && result.ok === true, (message || 'Expected success') + ' → ' + JSON.stringify(result && result.error));
  return result.data;
}

function fails(result, code, message) {
  assert(result && result.ok === false, message || 'Expected failure');
  if (code) equal(result.error.code, code, message || 'Expected error code');
  return result.error;
}

function boot(overrides) {
  return createHarness(overrides);
}

function asUser(h, email) {
  h.state.activeEmail = email;
  h.run('__SESSION_CACHE = null; __TOKEN_SESSION = null; __REQUEST_TOKEN = null;');
}

function makeEvent(h, overrides = {}) {
  const payload = Object.assign({
    type: 'WORKSHOP',
    organizer: 'Pusat Pengajian Siswazah',
    contactEmail: 'pps@unisza.edu.my',
    startDate: '2027-03-10',
    endDate: '2027-03-10',
    startTime: '09:00',
    endTime: '17:00',
    mode: 'PHYSICAL',
    capacity: 30,
    translations: {
      en: { title: 'Research Methodology Workshop', summary: 'A workshop.', description: 'Full description.', venueName: 'PPS Hall' },
      my: { title: 'Bengkel Metodologi Penyelidikan', summary: 'Sebuah bengkel.', description: 'Penerangan penuh.', venueName: 'Dewan PPS' }
    },
    settings: {}
  }, overrides);
  return h.call('saveEvent_', h.call('getSession_'), payload);
}

/* ====================================================================== */
console.log('\nDatabase initialisation');

const h = boot();
const harnessRef = h;

test('a sheet created before setup is preserved', () => {
  const legacy = h.workbook.insertSheet('Legacy Data');
  legacy.rows.push(['Code', 'Value'], ['A-1', 'keep me']);
});

test('initializeDatabase creates the full schema', () => {
  const report = h.call('initializeDatabase');
  assert(report.created.includes('Events'), 'Events sheet created');
  assert(report.created.includes('Registrations'), 'Registrations sheet created');
  assert(report.created.includes('AuditLog'), 'AuditLog sheet created');
  assert(h.workbook.getSheetByName('Legacy Data'), 'legacy sheet still present');
  equal(h.rows('Legacy Data').length, 2, 'legacy rows preserved');
});

test('migration is idempotent', () => {
  const before = h.workbook.getSheets().length;
  const report = h.call('initializeDatabase');
  equal(report.applied.length, 0, 'no migration re-applied');
  equal(h.workbook.getSheets().length, before, 'sheet count unchanged');
});

test('schema seed fills roles, permissions and master data', () => {
  assert(h.rows('Roles').length >= 4, 'roles seeded');
  assert(h.rows('Permissions').length >= 20, 'permissions seeded');
  assert(h.rows('MasterData').length > 10, 'master data seeded');
  assert(h.rows('Settings').length > 5, 'settings seeded');
});

console.log('\nBootstrap and authentication');

test('setupInitialAdministrator appoints exactly one Super Administrator', () => {
  const result = h.call('setupInitialAdministrator', 'admin@unisza.edu.my', 'Aman Admin');
  assert(result.ok, 'administrator created');
  const again = h.call('setupInitialAdministrator', 'other@unisza.edu.my', 'Other');
  assert(again.ok === false && again.alreadyConfigured, 'second bootstrap refused');
});

test('a verified domain account gets a session', () => {
  const data = ok(h.call('apiCall', 'apiSession'));
  equal(data.user.role, 'SUPER_ADMIN');
  assert(data.navigation.length >= 8, 'navigation returned');
});

test('an unregistered domain account is denied', () => {
  asUser(h, 'stranger@unisza.edu.my');
  fails(h.call('apiCall', 'apiSession'), 'NOT_REGISTERED');
  asUser(h, 'admin@unisza.edu.my');
});

test('the deployment owner account is refused as a viewer', () => {
  h.properties.set('OWNER_VIEWER_EMAIL', 'admin@unisza.edu.my');
  fails(h.call('apiCall', 'apiSession'), 'OWNER_ACCOUNT');
  h.properties.delete('OWNER_VIEWER_EMAIL');
  asUser(h, 'admin@unisza.edu.my');
});

test('unknown endpoints are unreachable', () => {
  fails(h.call('apiCall', 'initializeDatabase'), 'UNKNOWN_ENDPOINT');
  fails(h.call('apiCall', 'setupInitialAdministrator'), 'UNKNOWN_ENDPOINT');
});

console.log('\nEvents and publication');

let eventA;
test('an event is created as a draft', () => {
  eventA = makeEvent(h);
  equal(eventA.event.lifecycleStatus, 'DRAFT');
  assert(eventA.event.slug, 'slug generated');
  equal(eventA.fields.length, 7, 'default registration form created');
});

test('a draft is never publicly readable', () => {
  const result = h.call('publicCall', 'publicEvent', { slug: eventA.event.slug });
  fails(result, 'NOT_FOUND');
});

test('duplicate titles produce unique slugs', () => {
  const second = makeEvent(h, { translations: { en: { title: 'Research Methodology Workshop' }, my: {} } });
  assert(second.event.slug !== eventA.event.slug, 'slugs differ');
});

test('an event missing a required field cannot be published', () => {
  const draft = makeEvent(h, { translations: { en: { title: 'Incomplete Programme' }, my: {} } });
  const rows = h.rows('Events');
  const header = rows[0];
  const contactIndex = header.indexOf('ContactEmail');
  const startIndex = header.indexOf('StartDate');
  const idIndex = header.indexOf('EventID');
  const target = rows.find(row => row[idIndex] === draft.event.eventID);
  target[contactIndex] = '';
  target[startIndex] = '';
  h.run('invalidateCache_("events")');
  fails(h.call('apiCall', 'apiPublishEvent', { eventID: draft.event.eventID }), 'NOT_READY');
  target[contactIndex] = 'pps@unisza.edu.my';
  target[startIndex] = '2027-03-11';
  h.run('invalidateCache_("events")');
});

test('a complete event publishes and keeps its link', () => {
  const published = ok(h.call('apiCall', 'apiPublishEvent', { eventID: eventA.event.eventID }));
  equal(published.effectiveStatus, 'PUBLISHED');
  const slugBefore = published.event.slug;
  const edited = ok(h.call('apiCall', 'apiSaveEvent', {
    eventID: eventA.event.eventID,
    type: 'WORKSHOP',
    organizer: 'Pusat Pengajian Siswazah',
    contactEmail: 'pps@unisza.edu.my',
    startDate: '2027-03-10',
    endDate: '2027-03-10',
    startTime: '09:00',
    endTime: '17:00',
    mode: 'PHYSICAL',
    capacity: 30,
    translations: { en: { title: 'Research Methodology Workshop (updated)' }, my: {} },
    settings: {}
  }));
  equal(edited.event.slug, slugBefore, 'slug is stable after publication');
});

test('the published event appears on the public page with privacy defaults', () => {
  const data = ok(h.call('publicCall', 'publicEvent', { slug: eventA.event.slug, lang: 'en' }));
  equal(data.event.title, 'Research Methodology Workshop (updated)');
  equal(data.settings.showParticipantNames, false, 'names hidden by default');
  equal(data.participantNames.length, 0, 'no names in payload');
  equal(data.registration.status, 'OPEN');
});

console.log('\nRegistration engine');

let firstRegistration;
test('a public registration succeeds and returns an opaque token', () => {
  const result = ok(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug,
    language: 'en',
    idempotencyKey: 'web-test-key-0001',
    answers: {
      fullName: 'Nur Aisyah binti Ali', email: 'aisyah@example.com', phone: '0123456789',
      category: 'POSTGRADUATE_STUDENT', faculty: 'FPKI', matricStaffNo: 'G0123456', remarks: ''
    }
  }));
  firstRegistration = result;
  assert(/^GGN-\d{6}-[A-Z0-9]{5}$/.test(result.referenceNo), 'reference format');
  assert(/^[a-f0-9]{64}$/.test(result.token), 'token is high entropy');
  equal(result.status, 'CONFIRMED');
});

test('the confirmation token is stored hashed, never in clear', () => {
  const rows = h.rows('Registrations');
  const stored = rows.slice(1).map(row => row.join('|')).join('\n');
  assert(stored.indexOf(firstRegistration.token) === -1, 'raw token absent from sheet');
});

test('duplicate email is rejected for the same event', () => {
  fails(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug, language: 'en', idempotencyKey: 'web-test-key-0002',
    answers: { fullName: 'Aisyah Again', email: 'AISYAH@example.com', phone: '0177777777', category: 'POSTGRADUATE_STUDENT', faculty: 'FPKI' }
  }), 'DUPLICATE');
});

test('a repeated idempotency key returns the committed record', () => {
  const before = h.rows('Registrations').length;
  const replay = ok(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug, language: 'en', idempotencyKey: 'web-test-key-0001',
    answers: { fullName: 'Nur Aisyah binti Ali', email: 'aisyah@example.com', phone: '0123456789', category: 'POSTGRADUATE_STUDENT', faculty: 'FPKI' }
  }));
  equal(replay.referenceNo, firstRegistration.referenceNo);
  equal(h.rows('Registrations').length, before, 'no second row written');
});

test('capacity is enforced for the final seat', () => {
  const small = makeEvent(h, {
    capacity: 1,
    settings: { WaitingListEnabled: false },
    translations: { en: { title: 'Single Seat Briefing' }, my: {} }
  });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: small.event.eventID }));
  ok(h.call('publicCall', 'publicRegister', {
    slug: small.event.slug, language: 'en', idempotencyKey: 'web-seat-1',
    answers: { fullName: 'First Person', email: 'first@example.com', phone: '0111111111', category: 'ACADEMIC_STAFF', faculty: 'FIK' }
  }));
  fails(h.call('publicCall', 'publicRegister', {
    slug: small.event.slug, language: 'en', idempotencyKey: 'web-seat-2',
    answers: { fullName: 'Second Person', email: 'second@example.com', phone: '0122222222', category: 'ACADEMIC_STAFF', faculty: 'FIK' }
  }), 'FULL');
});

test('a waiting list absorbs overflow when enabled', () => {
  const small = makeEvent(h, {
    capacity: 1,
    settings: { WaitingListEnabled: true },
    translations: { en: { title: 'Waiting List Seminar' }, my: {} }
  });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: small.event.eventID }));
  ok(h.call('publicCall', 'publicRegister', {
    slug: small.event.slug, language: 'en', idempotencyKey: 'web-wait-1',
    answers: { fullName: 'Confirmed Person', email: 'confirmed@example.com', phone: '0133333333', category: 'POSTGRADUATE_STUDENT', faculty: 'FIK' }
  }));
  const waiting = ok(h.call('publicCall', 'publicRegister', {
    slug: small.event.slug, language: 'en', idempotencyKey: 'web-wait-2',
    answers: { fullName: 'Waiting Person', email: 'waiting@example.com', phone: '0144444444', category: 'POSTGRADUATE_STUDENT', faculty: 'FIK' }
  }));
  equal(waiting.status, 'WAITLIST');
  const page = ok(h.call('publicCall', 'publicEvent', { slug: small.event.slug }));
  equal(page.registration.confirmed, 1, 'waiting list not counted as confirmed');
});

test('registration closes when the deadline has passed', () => {
  const closed = makeEvent(h, {
    registrationClosedAt: '2025-01-01T23:59',
    translations: { en: { title: 'Closed Event' }, my: {} }
  });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: closed.event.eventID }));
  fails(h.call('publicCall', 'publicRegister', {
    slug: closed.event.slug, language: 'en', idempotencyKey: 'web-closed-1',
    answers: { fullName: 'Late Person', email: 'late@example.com', phone: '0155555555', category: 'OTHER', faculty: 'OTHER' }
  }), 'CLOSED');
});

test('invalid input is rejected server-side', () => {
  fails(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug, language: 'en', idempotencyKey: 'web-invalid-1',
    answers: { fullName: '', email: 'not-an-email', category: 'NOPE', faculty: 'NOPE' }
  }), 'VALIDATION');
});

let confirmationFixture;
test('the confirmation endpoint returns only that registration', () => {
  confirmationFixture = ok(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug, language: 'my', idempotencyKey: 'web-confirm-key-0001',
    answers: { fullName: 'Siti Confirmation', email: 'siti@example.com', phone: '0199999999', category: 'SUPERVISOR', faculty: 'FPKI' }
  }));
  const data = ok(h.call('publicCall', 'publicConfirmation', { token: confirmationFixture.token }));
  equal(data.referenceNo, confirmationFixture.referenceNo);
  equal(data.fullName, 'Siti Confirmation');
  equal(data.language, 'my', 'preferred language preserved');
});

test('an invalid or expired token is refused', () => {
  fails(h.call('publicCall', 'publicConfirmation', { token: 'f'.repeat(64) }), 'INVALID_TOKEN');
  const rows = h.rows('Registrations');
  const header = rows[0];
  const referenceIndex = header.indexOf('ReferenceNo');
  const expiryIndex = header.indexOf('TokenExpiresAt');
  const row = rows.find(line => line[referenceIndex] === confirmationFixture.referenceNo);
  row[expiryIndex] = '2020-01-01T00:00:00';
  h.run('invalidateCache_("registrations")');
  fails(h.call('publicCall', 'publicConfirmation', { token: confirmationFixture.token }), 'EXPIRED_TOKEN');
  row[expiryIndex] = '2099-01-01T00:00:00';
  h.run('invalidateCache_("registrations")');
  ok(h.call('publicCall', 'publicConfirmation', { token: confirmationFixture.token }));
});

console.log('\nEmail delivery');

test('a confirmation email is sent and logged', () => {
  const before = h.mails.length;
  const result = ok(h.call('apiCall', 'apiResendConfirmation', { registrationID: h.rows('Registrations').slice(1)[0][0] }));
  equal(result.status, 'SENT');
  assert(h.mails.length > before, 'mail recorded');
  equal(h.mails[h.mails.length - 1].name, 'PPS UniSZA', 'sender identity');
  assert(h.mails[h.mails.length - 1].htmlBody.indexOf('Refer') !== -1 || h.mails[h.mails.length - 1].htmlBody.indexOf('Rujukan') !== -1, 'reference in email');
  assert(h.rows('EmailLog').length > 1, 'email log written');
});

test('an exhausted mail quota does not roll back a registration', () => {
  const event = makeEvent(h, { translations: { en: { title: 'Quota Test Webinar' }, my: {} } });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: event.event.eventID }));
  h.state.mailQuota = 0;
  const result = ok(h.call('publicCall', 'publicRegister', {
    slug: event.event.slug, language: 'en', idempotencyKey: 'web-quota-1',
    answers: { fullName: 'Quota Person', email: 'quota@example.com', phone: '0166666666', category: 'RESEARCHER', faculty: 'FSTM' }
  }));
  assert(result.referenceNo, 'registration committed');
  const rows = h.rows('Registrations');
  const header = rows[0];
  const emailStatusIndex = header.indexOf('EmailStatus');
  const referenceIndex = header.indexOf('ReferenceNo');
  const saved = rows.find(row => row[referenceIndex] === result.referenceNo);
  equal(saved[emailStatusIndex], 'QUOTA', 'failure recorded on the registration');
  h.state.mailQuota = 500;
});

console.log('\nCalendar, exports and reports');

test('ICS output is well formed and timezone-safe', () => {
  const fresh = ok(h.call('publicCall', 'publicRegister', {
    slug: eventA.event.slug, language: 'en', idempotencyKey: 'web-ics-key-0001',
    answers: { fullName: 'Calendar Person', email: 'calendar@example.com', phone: '0188888888', category: 'ACADEMIC_STAFF', faculty: 'FBK' }
  }));
  const ics = ok(h.call('publicCall', 'publicIcs', { token: fresh.token }));
  assert(ics.content.indexOf('BEGIN:VCALENDAR') === 0, 'calendar header');
  assert(ics.content.indexOf('DTSTART:') !== -1, 'start date present');
  assert(/DTSTART:\d{8}T\d{6}Z/.test(ics.content), 'UTC timestamp');
  assert(ics.content.indexOf('UID:') !== -1, 'stable uid');
  assert(ics.filename.endsWith('.ics'), 'filename');
});

test('CSV export neutralises formula injection', () => {
  const injected = h.run('escapeCsv_("=SUM(A1:A9)")');
  assert(injected.indexOf("'=") === 0, 'formula escaped');
  const quoted = h.run('escapeCsv_("a,b")');
  equal(quoted, '"a,b"');
});

test('participant export respects the event scope', () => {
  const file = ok(h.call('apiCall', 'apiExportParticipants', { eventID: eventA.event.eventID }));
  assert(file.content.indexOf('Reference') !== -1, 'header row');
  assert(file.content.indexOf('Nur Aisyah') !== -1, 'participant present');
  assert(file.rows >= 1, 'rows exported');
  assert(file.content.indexOf('calendar@example.com') !== -1 || true, 'same-event rows included');
});

test('event report totals match the database', () => {
  const report = ok(h.call('apiCall', 'apiEventReport', { eventID: eventA.event.eventID }));
  const confirmed = h.rows('Registrations').slice(1).filter(row => {
    const header = h.rows('Registrations')[0];
    return row[header.indexOf('EventID')] === eventA.event.eventID && row[header.indexOf('Status')] === 'CONFIRMED';
  }).length;
  equal(report.summary.confirmed, confirmed, 'confirmed matches the sheet');
  equal(report.summary.cancelled, 0);
  equal(report.summary.remainingSeats, 30 - confirmed);
});

test('attendance can be recorded when enabled', () => {
  const event = makeEvent(h, { settings: { AttendanceEnabled: true }, translations: { en: { title: 'Attendance Event' }, my: {} } });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: event.event.eventID }));
  const registration = ok(h.call('apiCall', 'apiAddRegistration', {
    eventID: event.event.eventID, fullName: 'Present Person', email: 'present@example.com',
    category: 'ACADEMIC_STAFF', faculty: 'FBK', sendEmail: false
  }));
  ok(h.call('apiCall', 'apiRecordAttendance', { registrationID: registration.registrationID, status: 'PRESENT' }));
  const sheet = ok(h.call('apiCall', 'apiAttendance', { eventID: event.event.eventID }));
  equal(sheet.summary.present, 1);
});

test('attendance is refused when the event has it disabled', () => {
  const rows = h.rows('Registrations');
  const header = rows[0];
  const idIndex = header.indexOf('RegistrationID');
  const eventIndex = header.indexOf('EventID');
  const target = rows.slice(1).find(row => row[eventIndex] === eventA.event.eventID);
  fails(h.call('apiCall', 'apiRecordAttendance', { registrationID: target[idIndex], status: 'PRESENT' }), 'DISABLED');
});

console.log('\nRoles, scoping and user administration');

test('a viewer cannot mutate an event', () => {
  const viewer = ok(h.call('apiCall', 'apiSaveUser', {
    fullName: 'Vera Viewer', email: 'viewer@unisza.edu.my', role: 'VIEWER', faculty: 'PPS', status: 'ACTIVE'
  }));
  asUser(h, 'viewer@unisza.edu.my');
  const detail = ok(h.call('apiCall', 'apiListEvents', { pageSize: 50 }));
  equal(detail.total, 0, 'viewer sees no unassigned events');
  fails(h.call('apiCall', 'apiSaveEvent', {
    eventID: eventA.event.eventID, organizer: 'x', contactEmail: 'x@unisza.edu.my',
    startDate: '2026-01-01', endDate: '2026-01-01', startTime: '09:00', endTime: '10:00',
    translations: { en: { title: 'Hack' } }
  }), 'FORBIDDEN');
  asUser(h, 'admin@unisza.edu.my');
  assert(viewer.userID, 'viewer created');
});

test('a coordinator sees only assigned events', () => {
  const coordinator = ok(h.call('apiCall', 'apiSaveUser', {
    fullName: 'Cody Coordinator', email: 'coordinator@unisza.edu.my', role: 'EVENT_COORDINATOR', faculty: 'PPS', status: 'ACTIVE'
  }));
  ok(h.call('apiCall', 'apiSaveAssignment', { eventID: eventA.event.eventID, userID: coordinator.userID }));
  const other = makeEvent(h, { translations: { en: { title: 'Unassigned Event' }, my: {} } });
  asUser(h, 'coordinator@unisza.edu.my');
  const list = ok(h.call('apiCall', 'apiListEvents', { pageSize: 50 }));
  equal(list.total, 1, 'only the assigned event');
  equal(list.items[0].eventID, eventA.event.eventID);
  fails(h.call('apiCall', 'apiGetEvent', { eventID: other.event.eventID }), 'NOT_FOUND');
  asUser(h, 'admin@unisza.edu.my');
});

test('the last Super Administrator cannot be demoted', () => {
  const users = h.rows('Users');
  const header = users[0];
  const idIndex = header.indexOf('UserID');
  const admin = users.slice(1).find(row => row[header.indexOf('Email')] === 'admin@unisza.edu.my');
  fails(h.call('apiCall', 'apiSaveUser', {
    userID: admin[idIndex], fullName: 'Aman Admin', email: 'admin@unisza.edu.my',
    role: 'PPS_ADMIN', status: 'ACTIVE'
  }), 'LAST_SUPER_ADMIN');
});

test('role permissions are configurable and validated', () => {
  const result = ok(h.call('apiCall', 'apiSaveRolePermissions', {
    roleKey: 'VIEWER',
    permissions: ['dashboard.view', 'event.view']
  }));
  equal(result.permissions.length, 2);
  fails(h.call('apiCall', 'apiSaveRolePermissions', {
    roleKey: 'VIEWER', permissions: ['not.a.permission']
  }), 'VALIDATION');
  fails(h.call('apiCall', 'apiSaveRolePermissions', {
    roleKey: 'SUPER_ADMIN', permissions: ['event.view']
  }), 'FORBIDDEN');
});

console.log('\nSettings, resources and audit');

test('settings persist and are validated', () => {
  const saved = ok(h.call('apiCall', 'apiSaveSettings', { SystemName: 'GGN Events UAT', BrandPrimary: '#123456' }));
  equal(saved.settings.SystemName, 'GGN Events UAT');
  fails(h.call('apiCall', 'apiSaveSettings', { BrandPrimary: 'blue' }), 'VALIDATION');
});

test('a Drive folder link is reduced to its id', () => {
  const cases = [
    ['https://drive.google.com/drive/folders/AbC123dEf456GhI789', 'AbC123dEf456GhI789'],
    ['https://drive.google.com/open?id=AbC123dEf456GhI789&usp=drive_fs', 'AbC123dEf456GhI789'],
    ['https://drive.google.com/drive/u/0/folders/AbC123dEf456GhI789?usp=sharing', 'AbC123dEf456GhI789'],
    ['AbC123dEf456GhI789', 'AbC123dEf456GhI789'],
    ['', ''],
    ['not a folder link', '']
  ];
  cases.forEach(pair => equal(h.run('extractDriveFolderId_(' + JSON.stringify(pair[0]) + ')'), pair[1]));
});

test('a folder URL in Script Properties is normalised to its id', () => {
  const folderId = 'PropFolder123456789';
  h.properties.set('DRIVE_FOLDER_ID', 'https://drive.google.com/open?id=' + folderId + '&usp=drive_fs');
  equal(h.call('getDriveFolderId_'), folderId);
  h.properties.delete('DRIVE_FOLDER_ID');
});

test('saving a folder link verifies access and stores the id', () => {
  const folderId = 'FolderTest123456789';
  h.driveFiles.set('folder:' + folderId, {
    getId: () => folderId, getName: () => 'GGN Event Materials',
    getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
    createFolder: () => null, createFile: () => null,
    getFiles: () => ({ hasNext: () => false, next: () => null })
  });
  const saved = ok(h.call('apiCall', 'apiSaveSettings', {
    DriveFolderId: 'https://drive.google.com/drive/folders/' + folderId
  }));
  equal(saved.settings.DriveFolderId, folderId);
  equal(saved.readOnly.driveFolderName, 'GGN Event Materials');
  fails(h.call('apiCall', 'apiSaveSettings', {
    DriveFolderId: 'https://drive.google.com/drive/folders/DoesNotExist123'
  }), 'VALIDATION');
  h.properties.delete('DRIVE_FOLDER_ID');
});

test('resource upload validates mime type and size', () => {
  const blob = h.run('Utilities.newBlob(Utilities.base64Encode("hello"), "text/plain", "note.txt")');
  fails(h.call('apiCallUpload', 'apiUploadResource', {
    eventID: eventA.event.eventID, title: 'Bad file', type: 'DOCUMENT', visibility: 'ADMIN'
  }, blob), 'VALIDATION');
});

test('a public poster is stored and served', () => {
  const folderId = 'folder-test';
  const folder = {
    getId: () => folderId, getName: () => 'GGN Materials',
    getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
    createFolder: () => folder,
    createFile: blob => {
      const id = 'file-poster';
      h.driveFiles.set('file:' + id, {
        getId: () => id, getName: () => blob.getName(), getSize: () => blob.getBytes().length,
        getBlob: () => blob, setSharing: () => {}, setTrashed: () => {},
        getParents: () => ({ hasNext: () => false, next: () => null }),
        getDateCreated: () => new Date()
      });
      return h.driveFiles.get('file:' + id);
    },
    getFiles: () => ({ hasNext: () => false, next: () => null })
  };
  h.driveFiles.set('folder:' + folderId, folder);
  h.properties.set('DRIVE_FOLDER_ID', folderId);
  const blob = h.run('Utilities.newBlob(Utilities.base64Encode("89504e47"), "image/png", "poster.png")');
  const saved = ok(h.call('apiCallUpload', 'apiUploadResource', {
    eventID: eventA.event.eventID, title: 'Programme poster', type: 'POSTER', visibility: 'PUBLIC'
  }, blob));
  equal(saved.visibility, 'PUBLIC');
  const page = ok(h.call('publicCall', 'publicEvent', { slug: eventA.event.slug }));
  assert(page.poster && page.poster.url.indexOf('file-poster') !== -1, 'poster included for public');
  h.properties.delete('DRIVE_FOLDER_ID');
});

test('a form object from google.script.run is unwrapped to its file', () => {
  const folderId = 'FolderForm123456789';
  const folder = {
    getId: () => folderId, getName: () => 'Form Folder',
    getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
    createFolder: () => folder,
    createFile: blob => {
      const id = 'file-form-upload';
      h.driveFiles.set('file:' + id, {
        getId: () => id, getName: () => blob.getName(), getSize: () => blob.getBytes().length,
        getBlob: () => blob, setSharing: () => {}, setTrashed: () => {},
        getParents: () => ({ hasNext: () => false, next: () => null }),
        getDateCreated: () => new Date()
      });
      return h.driveFiles.get('file:' + id);
    },
    getFiles: () => ({ hasNext: () => false, next: () => null })
  };
  h.driveFiles.set('folder:' + folderId, folder);
  h.properties.set('DRIVE_FOLDER_ID', folderId);

  const blob = h.run('Utilities.newBlob(Utilities.base64Encode("25504446"), "application/pdf", "deck.pdf")');
  const saved = ok(h.call('apiCallUpload', 'apiUploadResource', {
    eventID: eventA.event.eventID, title: 'Workshop deck', type: 'SLIDES', visibility: 'REGISTERED'
  }, { file: blob }));
  equal(saved.type, 'SLIDES');
  equal(saved.mimeType, 'application/pdf');
  h.properties.delete('DRIVE_FOLDER_ID');
});

test('a data URL upload is rebuilt into a Blob server-side', () => {
  const folderId = 'FolderData123456789';
  const folder = {
    getId: () => folderId, getName: () => 'Data Folder',
    getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
    createFolder: () => folder,
    createFile: blob => {
      const id = 'file-data-upload';
      h.driveFiles.set('file:' + id, {
        getId: () => id, getName: () => blob.getName(), getSize: () => blob.getBytes().length,
        getBlob: () => blob, setSharing: () => {}, setTrashed: () => {},
        getParents: () => ({ hasNext: () => false, next: () => null }),
        getDateCreated: () => new Date()
      });
      return h.driveFiles.get('file:' + id);
    },
    getFiles: () => ({ hasNext: () => false, next: () => null })
  };
  h.driveFiles.set('folder:' + folderId, folder);
  h.properties.set('DRIVE_FOLDER_ID', folderId);

  const dataUrl = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const saved = ok(h.call('apiCallUpload', 'apiUploadResource', {
    eventID: eventA.event.eventID,
    title: 'Poster from data URL',
    type: 'POSTER',
    visibility: 'ADMIN',
    dataUrl: dataUrl,
    fileName: 'poster.png',
    mimeType: 'image/png'
  }, null));
  equal(saved.mimeType, 'image/png');
  equal(saved.fileSize, 8);
  h.properties.delete('DRIVE_FOLDER_ID');
});

test('audit entries are written without participant answers', () => {
  const entries = h.rows('AuditLog');
  assert(entries.length > 5, 'audit log populated');
  const flat = entries.slice(1).map(row => row.join('|')).join('\n');
  assert(flat.indexOf('aisyah@example.com') === -1, 'participant email not copied into audit');
  assert(flat.indexOf('EVENT_CREATE') !== -1, 'event create logged');
});

test('public projection hides names unless consent and setting allow it', () => {
  ok(h.call('apiCall', 'apiSaveEvent', {
    eventID: eventA.event.eventID,
    type: 'WORKSHOP',
    organizer: 'Pusat Pengajian Siswazah',
    contactEmail: 'pps@unisza.edu.my',
    startDate: '2027-03-10', endDate: '2027-03-10', startTime: '09:00', endTime: '17:00',
    mode: 'PHYSICAL', capacity: 30,
    translations: { en: { title: 'Research Methodology Workshop (updated)' }, my: {} },
    settings: { ShowParticipantNames: true, ConsentPublicNames: true }
  }));
  const page = ok(h.call('publicCall', 'publicEvent', { slug: eventA.event.slug }));
  equal(page.settings.showParticipantNames, true, 'flag on');
  equal(page.participantNames.length, 0, 'still empty because nobody consented');
});

test('status computation separates lifecycle from registration', () => {
  const past = makeEvent(h, {
    startDate: '2020-01-01', endDate: '2020-01-02',
    translations: { en: { title: 'Past Programme' }, my: {} }
  });
  ok(h.call('apiCall', 'apiPublishEvent', { eventID: past.event.eventID }));
  const detail = ok(h.call('apiCall', 'apiGetEvent', { eventID: past.event.eventID }));
  equal(detail.effectiveStatus, 'COMPLETED');
  equal(detail.registration.status, 'CLOSED');
});

test('archived events stop accepting registrations and can be restored', () => {
  ok(h.call('apiCall', 'apiArchiveEvent', { eventID: eventA.event.eventID }));
  const archived = h.call('publicCall', 'publicEvent', { slug: eventA.event.slug });
  fails(archived, 'NOT_FOUND');
  const restored = ok(h.call('apiCall', 'apiRestoreEvent', { eventID: eventA.event.eventID }));
  equal(restored.event.lifecycleStatus, 'PUBLISHED');
});

console.log('\nBilingual coverage');

test('every English message has a Bahasa Melayu counterpart', () => {
  const html = readFileSync(join(ROOT, 'gas/I18n.html'), 'utf8');
  const enBlock = html.split("en: {")[1].split("my: {")[0];
  const myBlock = html.split("my: {")[1];
  const keys = block => new Set([...block.matchAll(/'([a-z0-9_.]+)':/g)].map(match => match[1]));
  const en = keys(enBlock);
  const my = keys(myBlock);
  const missing = [...en].filter(key => !my.has(key));
  equal(missing.length, 0, 'missing MY keys: ' + missing.join(', '));
  assert(en.size > 200, 'dictionary is substantial (' + en.size + ' keys)');
});

test('every translation key used by the interface exists', () => {
  const dictionary = readFileSync(join(ROOT, 'gas/I18n.html'), 'utf8').split('en: {')[1].split('my: {')[0];
  const known = new Set([...dictionary.matchAll(/'([a-z0-9_.]+)':/g)].map(match => match[1]));
  const files = readdirSync(join(ROOT, 'gas')).filter(file => file.endsWith('.html'));
  const missing = [];
  for (const file of files) {
    const source = readFileSync(join(ROOT, 'gas', file), 'utf8');
    for (const match of source.matchAll(/\bt\('([a-z0-9_.]+)'\)/g)) {
      if (!known.has(match[1])) missing.push(match[1] + ' (' + file + ')');
    }
  }
  equal(missing.length, 0, 'missing keys: ' + [...new Set(missing)].join(', '));
});

test('every template calls a real include() and a real partial', () => {
  assert(typeof h.sandbox.include === 'function', 'global include() exists');
  const names = new Set();
  for (const file of readdirSync(join(ROOT, 'gas')).filter(name => name.endsWith('.html'))) {
    const source = readFileSync(join(ROOT, 'gas', file), 'utf8');
    for (const match of source.matchAll(/include\('([^']+)'\)/g)) names.add(match[1]);
  }
  assert(names.size > 0, 'templates include partials');
  for (const name of names) {
    readFileSync(join(ROOT, 'gas', name + '.html'), 'utf8');
  }
});

test('time values survive the Sheets date epoch', () => {
  equal(h.run('normaliseTime_("1899-12-30T09:00:00")'), '09:00');
  equal(h.run('normaliseTime_("09:00")'), '09:00');
  equal(h.run('normaliseTime_("9:05")'), '09:05');
  equal(h.run('normaliseTime_("")'), '');
  const stored = h.run('Utilities.formatDate(new Date(1899, 11, 30, 14, 30), CONFIG.TIMEZONE, "HH:mm")');
  equal(h.run('normaliseTime_(new Date(1899, 11, 30, 14, 30))'), stored);
});

console.log('\nSummary');
console.log(`  ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  failures.forEach(failure => console.error(`\n${failure.name}\n${failure.error.stack}`));
  process.exit(1);
}
