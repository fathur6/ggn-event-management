#!/usr/bin/env node
/**
 * preview.mjs — renders the Apps Script templates into static HTML files with a
 * mocked google.script.run, so the client code can be exercised in a real
 * browser before deployment. Output goes to /tmp/ggn-preview.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAS = join(ROOT, 'gas');
const OUT = '/tmp/ggn-preview';
mkdirSync(OUT, { recursive: true });

const read = file => readFileSync(join(GAS, file), 'utf8');

function expand(html, depth = 0) {
  if (depth > 5) return html;
  return html.replace(/<\?!?=\s*include\('([^']+)'\)\s*\?>/g, (match, name) => expand(read(name + '.html'), depth + 1));
}

const BRANDING = {
  systemName: 'GGN Event Management',
  organisation: 'Pusat Pengajian Siswazah (PPS), UniSZA',
  organisationShort: 'PPS UniSZA',
  supportEmail: 'pps@unisza.edu.my',
  website: 'https://www.unisza.edu.my',
  primary: '#26355a',
  accent: '#b8863b',
  version: '1.0.0'
};

const NAV = [
  { key: 'dashboard', label: 'nav.dashboard', icon: 'grid' },
  { key: 'events', label: 'nav.events', icon: 'calendar' },
  { key: 'participants', label: 'nav.participants', icon: 'users' },
  { key: 'calendar', label: 'nav.calendar', icon: 'clock' },
  { key: 'resources', label: 'nav.resources', icon: 'folder' },
  { key: 'attendance', label: 'nav.attendance', icon: 'check' },
  { key: 'reports', label: 'nav.reports', icon: 'chart' },
  { key: 'notifications', label: 'nav.notifications', icon: 'mail' },
  { key: 'users', label: 'nav.users', icon: 'shield' },
  { key: 'settings', label: 'nav.settings', icon: 'sliders' },
  { key: 'audit', label: 'nav.audit', icon: 'list' }
];

const OPTIONS = {
  eventTypes: [
    { value: 'WORKSHOP', label: 'Workshop' }, { value: 'SEMINAR', label: 'Seminar' },
    { value: 'WEBINAR', label: 'Webinar' }, { value: 'TRAINING', label: 'Training' }
  ],
  categories: [
    { value: 'POSTGRADUATE_STUDENT', label: 'Postgraduate student' },
    { value: 'ACADEMIC_STAFF', label: 'Academic staff' }
  ],
  faculties: [{ value: 'FPKI', label: 'Faculty of Contemporary Islamic Studies' }, { value: 'FIK', label: 'Faculty of Informatics and Computing' }],
  targetGroups: [{ value: 'POSTGRADUATE', label: 'Postgraduate students' }],
  fieldTypes: ['TEXT', 'TEXTAREA', 'EMAIL'],
  modes: ['PHYSICAL', 'ONLINE', 'HYBRID'],
  resourceTypes: ['POSTER', 'SLIDES'],
  visibilities: ['PUBLIC', 'REGISTERED', 'ADMIN'],
  statuses: ['DRAFT', 'PUBLISHED']
};

const adminBoot = {
  mode: 'admin',
  page: 'admin',
  session: {
    userID: 'USR-1', fullName: 'Aman Fathurrahman', email: 'aman@unisza.edu.my',
    role: 'SUPER_ADMIN', faculty: 'PPS', authMethod: 'GOOGLE',
    capabilities: ['dashboard.view']
  },
  navigation: NAV,
  branding: BRANDING,
  defaults: { language: 'en', timezone: 'Asia/Kuala_Lumpur' },
  options: OPTIONS,
  initialRoute: 'dashboard',
  publicBaseUrl: 'https://script.google.com/macros/s/PREVIEW/exec',
  externalSignInEnabled: false,
  revision: 1,
  serverTime: '2026-12-10T09:00:00'
};

const sampleEvent = {
  slug: 'research-methodology-workshop',
  type: 'WORKSHOP',
  organizer: 'Pusat Pengajian Siswazah',
  coOrganizer: '',
  coordinatorName: 'Dr. Nurul Huda',
  contactEmail: 'pps@unisza.edu.my',
  contactPhone: '+609 668 8000',
  startDate: '2027-03-10',
  endDate: '2027-03-11',
  startTime: '09:00',
  endTime: '17:00',
  timeZone: 'Asia/Kuala_Lumpur',
  mode: 'PHYSICAL',
  title: 'Research Methodology Workshop for Postgraduate Students',
  summary: 'A two-day workshop on designing rigorous research, from problem statement to data analysis.',
  description: 'This workshop guides postgraduate candidates through the full research design cycle.\n\nSessions combine short lectures with hands-on clinics where candidates work on their own proposals.',
  objectives: 'Clarify a research problem\nSelect an appropriate methodology\nPrepare a defensible proposal',
  registrationInstructions: 'Please register using your institutional email address. Seats are limited to 60 participants.',
  venueName: 'Dewan Seminar, Pusat Pengajian Siswazah',
  venueAddress: 'Universiti Sultan Zainal Abidin, Gong Badak Campus, 21300 Kuala Nerus, Terengganu',
  mapsUrl: 'https://maps.google.com',
  itinerary: '',
  targetGroups: ['POSTGRADUATE'],
  lifecycleStatus: 'PUBLISHED',
  registrationStatus: 'OPEN',
  registrationReason: 'WITHIN_WINDOW'
};

const publicBoot = {
  mode: 'public',
  page: 'register',
  preview: false,
  event: {
    event: sampleEvent,
    language: 'en',
    defaultLanguage: 'en',
    settings: {
      showPoster: true, showParticipantNames: false, showRegistrationCount: true,
      showRemainingSeats: true, showClosingDate: true, showMaterials: true,
      calendarEnabled: true, waitingListEnabled: true, attendanceEnabled: false
    },
    registration: {
      capacity: 60, confirmed: 42, remainingSeats: 18, waitlist: 0,
      closesAt: '2027-03-01T23:59:00', opensAt: '', status: 'OPEN', utilization: 70
    },
    poster: null,
    resources: [],
    participantNames: [],
    fields: [
      { fieldKey: 'fullName', label: 'Full name', type: 'TEXT', required: true, options: [], help: '', placeholder: '', order: 1, core: true },
      { fieldKey: 'email', label: 'Email address', type: 'EMAIL', required: true, options: [], help: '', placeholder: '', order: 2, core: true },
      { fieldKey: 'phone', label: 'Telephone number', type: 'PHONE', required: true, options: [], help: '', placeholder: '', order: 3, core: true },
      { fieldKey: 'category', label: 'Participant category', type: 'SELECT', required: true, options: OPTIONS.categories, help: '', placeholder: '', order: 4, core: true },
      { fieldKey: 'faculty', label: 'Faculty / institute / organisation', type: 'SELECT', required: true, options: OPTIONS.faculties, help: '', placeholder: '', order: 5, core: true },
      { fieldKey: 'matricStaffNo', label: 'Matric or staff number', type: 'TEXT', required: false, options: [], help: '', placeholder: '', order: 6, core: true },
      { fieldKey: 'remarks', label: 'Remarks', type: 'TEXTAREA', required: false, options: [], help: '', placeholder: '', order: 7, core: true }
    ],
    contacts: { email: 'pps@unisza.edu.my', phone: '', organiser: 'PPS', supportEmail: 'pps@unisza.edu.my' }
  },
  branding: BRANDING,
  languages: ['en', 'my'],
  language: 'en',
  publicBaseUrl: 'https://script.google.com/macros/s/PREVIEW/exec',
  serverTime: '2026-12-10T09:00:00'
};

const sampleDetail = {
  event: {
    eventID: 'EVT-1', slug: sampleEvent.slug, type: 'WORKSHOP',
    organizer: 'Pusat Pengajian Siswazah', coOrganizer: '', coordinatorName: 'Dr. Nurul Huda',
    coordinatorEmail: 'nurul@unisza.edu.my', contactEmail: 'pps@unisza.edu.my', contactPhone: '+609 668 8000',
    startDate: '2027-03-10', endDate: '2027-03-11', startTime: '09:00', endTime: '17:00',
    timeZone: 'Asia/Kuala_Lumpur', mode: 'PHYSICAL', onlineMeetingUrl: '',
    meetingUrlVisibility: 'REGISTERED', capacity: 60, unlimitedCapacity: false,
    registrationOpenAt: '', registrationClosedAt: '2027-03-01T23:59:00',
    eligibility: '', registrationStatusOverride: 'AUTO', lifecycleStatus: 'DRAFT',
    publishedAt: '', archivedAt: '', createdBy: 'USR-1', createdAt: '2026-12-10T08:00:00',
    updatedAt: '2026-12-10T09:00:00'
  },
  translations: {
    en: {
      title: 'Research Methodology Workshop for Postgraduate Students',
      summary: sampleEvent.summary, description: sampleEvent.description,
      objectives: sampleEvent.objectives, registrationInstructions: sampleEvent.registrationInstructions,
      venueName: sampleEvent.venueName, venueAddress: sampleEvent.venueAddress,
      mapsUrl: '', itinerary: '', targetGroups: 'POSTGRADUATE'
    },
    my: {
      title: 'Bengkel Metodologi Penyelidikan untuk Pelajar Pascasiswazah',
      summary: '', description: '', objectives: '', registrationInstructions: '',
      venueName: 'Dewan Seminar, Pusat Pengajian Siswazah', venueAddress: '', mapsUrl: '',
      itinerary: '', targetGroups: 'POSTGRADUATE'
    }
  },
  settings: {
    DefaultLanguage: 'en', ShowPoster: true, ShowParticipantNames: false,
    ShowRegistrationCount: true, ShowRemainingSeats: true, ShowClosingDate: true,
    ShowMaterials: true, ConfirmEmailEnabled: true, AllowEmailCopy: true,
    CalendarEnabled: true, WaitingListEnabled: true, AttendanceEnabled: false,
    ConsentPublicNames: false
  },
  resources: [],
  fields: publicBoot.event.fields,
  assignments: [],
  counts: { confirmed: 42, waitlist: 2, cancelled: 1 },
  registration: { status: 'OPEN', reason: 'WITHIN_WINDOW' },
  effectiveStatus: 'DRAFT',
  readiness: { ready: true, missing: [] },
  permissions: {
    canEdit: true, canPublish: true, canArchive: true, canManageResources: true,
    canManageFields: true, canViewParticipants: true, canManageAssignments: true
  }
};

const MOCK_RESPONSES = {
  apiGetEvent: sampleDetail,
  apiSaveEvent: sampleDetail,
  apiListResources: [],
  apiAttendance: { participants: [], summary: { present: 0, absent: 0, notRecorded: 0, total: 0 } },
  apiListParticipants: { items: [], total: 0, page: 1, pageSize: 25, pages: 1, summary: { confirmed: 0, waitlist: 0, cancelled: 0, present: 0, absent: 0, notRecorded: 0 }, fields: [] },
  apiEventReport: {
    event: { eventID: 'EVT-1', slug: sampleEvent.slug, title: sampleEvent.title, startDate: sampleEvent.startDate, endDate: sampleEvent.endDate, organizer: sampleEvent.organizer, mode: 'PHYSICAL', lifecycleStatus: 'PUBLISHED', capacity: 60, unlimitedCapacity: false },
    summary: { total: 45, confirmed: 42, waitlist: 2, cancelled: 1, remainingSeats: 18, registrationRate: 70, attendanceRate: null, present: 0, absent: 0, attendanceEnabled: false },
    distribution: { category: [{ key: 'POST', label: 'Postgraduate student', count: 30, percent: 71 }], faculty: [{ key: 'FPKI', label: 'Faculty of Contemporary Islamic Studies', count: 12, percent: 29 }] },
    trend: [{ date: '2026-12-01', count: 4 }, { date: '2026-12-02', count: 9 }, { date: '2026-12-03', count: 6 }],
    generatedAt: '2026-12-10T09:00:00'
  },
  apiDashboard: {
    kpi: {
      totalEvents: 8, upcoming: 3, openForRegistration: 2, ongoing: 1, completed: 2,
      cancelled: 0, draft: 2, archived: 1, totalRegistered: 128, availableSeats: 46,
      capacityTotal: 180, attendanceRate: 82, confirmedTotal: 134, waitlistTotal: 6
    },
    upcoming: [{
      eventID: 'EVT-1', slug: sampleEvent.slug, title: sampleEvent.title, type: 'WORKSHOP',
      organizer: sampleEvent.organizer, startDate: '2027-03-10', endDate: '2027-03-11',
      startTime: '09:00', endTime: '17:00', mode: 'PHYSICAL', lifecycleStatus: 'PUBLISHED',
      registrationStatus: 'OPEN', capacity: 60, unlimitedCapacity: false, confirmed: 42,
      waitlist: 2, cancelled: 1, remainingSeats: 18, utilization: 70, defaultLanguage: 'en'
    }],
    recentRegistrations: [
      { registrationID: 'REG-1', referenceNo: 'GGN-261210-AB12C', fullName: 'Nur Aisyah binti Ali', eventID: 'EVT-1', eventTitle: sampleEvent.title, status: 'CONFIRMED', submittedAt: '2026-12-10T08:41:00' },
      { registrationID: 'REG-2', referenceNo: 'GGN-261210-DE34F', fullName: 'Muhammad Hafiz', eventID: 'EVT-1', eventTitle: sampleEvent.title, status: 'WAITLIST', submittedAt: '2026-12-10T08:12:00' }
    ],
    capacityAlerts: [], deadlines: [], events: [],
    distribution: {
      category: [
        { key: 'POSTGRADUATE_STUDENT', label: 'Postgraduate student', count: 96, percent: 72 },
        { key: 'ACADEMIC_STAFF', label: 'Academic staff', count: 26, percent: 19 },
        { key: 'EXTERNAL_PARTICIPANT', label: 'External participant', count: 12, percent: 9 }
      ],
      faculty: [
        { key: 'FPKI', label: 'Faculty of Contemporary Islamic Studies', count: 34, percent: 25 },
        { key: 'FIK', label: 'Faculty of Informatics and Computing', count: 28, percent: 21 },
        { key: 'FBK', label: 'Faculty of Languages and Communication', count: 22, percent: 16 }
      ]
    },
    attendance: { present: 92, marked: 112, rate: 82 },
    generatedAt: '2026-12-10T09:00:00', revision: 1
  },
  apiListEvents: { items: [], total: 0, page: 1, pageSize: 20, pages: 1 },
  apiListUsers: { users: [], roles: [], assignments: [], permissionCatalog: [], assignableRoles: [] },
  apiSettings: {
    settings: {
      SystemName: 'GGN Event Management', OrganisationName: 'Pusat Pengajian Siswazah (PPS), UniSZA',
      OrganisationShort: 'PPS UniSZA', SupportEmail: 'pps@unisza.edu.my', SupportPhone: '',
      WebsiteUrl: 'https://www.unisza.edu.my', DefaultLanguage: 'en', TimeZone: 'Asia/Kuala_Lumpur',
      DefaultEventCapacity: 50, DefaultWaitingList: 'true', DefaultConfirmationEmail: 'true',
      DefaultCalendarEnabled: 'true', DefaultAttendanceEnabled: 'false',
      DefaultShowParticipantNames: 'false', DefaultShowRemainingSeats: 'true',
      RegistrationLinkBase: '', DriveFolderId: '', BrandPrimary: '#26355a', BrandAccent: '#b8863b'
    },
    masterData: [], readOnly: { spreadsheetId: '••••', driveFolderId: '', systemDefaultLanguage: 'en', externalStaffSignIn: false, ownerViewerConfigured: true, version: '1.0.0', schemaVersion: '1.0.0' },
    mail: { remaining: 1420, available: true }
  },
  apiEmailLog: { entries: [], quota: { remaining: 1420, available: true } },
  apiAuditLog: { entries: [] }
};

const MOCK_SCRIPT = `
<script>
  window.__PREVIEW_ERRORS__ = [];
  window.addEventListener('error', function (event) {
    window.__PREVIEW_ERRORS__.push(String(event.message) + ' @ ' + (event.filename || '') + ':' + event.lineno);
  });
  window.addEventListener('unhandledrejection', function (event) {
    window.__PREVIEW_ERRORS__.push('unhandled rejection: ' + String(event.reason && event.reason.message || event.reason));
  });
  var MOCK = ${JSON.stringify(MOCK_RESPONSES)};
  window.google = { script: { run: (function () {
    function make() {
      var handlers = {};
      var api = {
        withSuccessHandler: function (fn) { handlers.success = fn; return api; },
        withFailureHandler: function (fn) { handlers.failure = fn; return api; }
      };
      ['apiCall', 'publicCall', 'apiUploadResource'].forEach(function (name) {
        api[name] = function (fnName) {
          var data = MOCK[fnName];
          setTimeout(function () {
            if (data === undefined) {
              handlers.success && handlers.success({ ok: true, data: {} });
            } else {
              handlers.success && handlers.success({ ok: true, data: data });
            }
          }, 5);
          return api;
        };
      });
      return api;
    }
    return make();
  })() } };
</script>`;

function renderAdmin() {
  let html = read('AdminIndex.html');
  html = expand(html)
    .replace(/<\?!?=\s*appTitle\s*\?>/g, 'GGN Event Management · Preview')
    .replace(/<\?!?=\s*bootJson\s*\?>/g, JSON.stringify(adminBoot))
    .replace('<head>', '<head>' + MOCK_SCRIPT);
  writeFileSync(join(OUT, 'admin.html'), html);
  return html.length;
}

function renderPublic() {
  let html = read('PublicIndex.html');
  html = expand(html)
    .replace(/<\?!?=\s*appTitle\s*\?>/g, 'Event · Preview')
    .replace(/<\?!?=\s*bootJson\s*\?>/g, JSON.stringify(publicBoot))
    .replace('<head>', '<head>' + MOCK_SCRIPT);
  writeFileSync(join(OUT, 'public.html'), html);
  return html.length;
}

console.log('admin.html  ', Math.round(renderAdmin() / 1024) + ' KB');
console.log('public.html ', Math.round(renderPublic() / 1024) + ' KB');
console.log('written to  ', OUT);
