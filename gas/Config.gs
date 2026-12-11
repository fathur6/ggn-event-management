/**
 * Config.gs — constants, schema definition and environment helpers.
 *
 * Environment identifiers live in Script Properties, never in source control:
 *   SPREADSHEET_ID      required, the GGN workbook used by this module
 *   DRIVE_FOLDER_ID     optional, default upload folder for event resources
 *   SYSTEM_DEFAULT_LANG optional, en or my (default en)
 *   EXTERNAL_STAFF_SIGNIN optional, "true" enables email-code sign-in for staff
 *                       outside the deployment's Workspace domain
 *   OWNER_VIEWER_EMAIL  optional, deployment owner account refused as a viewer
 *   SUPPORT_EMAIL       optional, reply-to address used by outgoing mail
 */

var CONFIG = {
  SYSTEM_NAME: 'GGN Event Management',
  SYSTEM_SHORT: 'GGN Events',
  ORGANISATION: 'Pusat Pengajian Siswazah (PPS), UniSZA',
  ORGANISATION_SHORT: 'PPS UniSZA',
  VERSION: '1.0.0',
  TIMEZONE: 'Asia/Kuala_Lumpur',
  LOCALE: { en: 'en-MY', my: 'ms-MY' },
  DEFAULT_LANG: 'en',
  LANGUAGES: ['en', 'my'],
  CACHE_SECONDS: 120,
  REVISION_KEY: 'DATA_REVISION',
  SCHEMA_VERSION: '1.0.0',

  SHEETS: {
    events: 'Events',
    eventTranslations: 'EventTranslations',
    eventResources: 'EventResources',
    registrations: 'Registrations',
    registrationFields: 'RegistrationFields',
    registrationResponses: 'RegistrationResponses',
    eventSettings: 'EventSettings',
    eventAssignments: 'EventAssignments',
    users: 'Users',
    roles: 'Roles',
    permissions: 'Permissions',
    rolePermissions: 'RolePermissions',
    settings: 'Settings',
    masterData: 'MasterData',
    attendance: 'Attendance',
    emailLog: 'EmailLog',
    auditLog: 'AuditLog',
    schemaVersion: 'SchemaVersion'
  },

  ID_COLUMNS: {
    events: 'EventID',
    eventTranslations: 'TranslationID',
    eventResources: 'ResourceID',
    registrations: 'RegistrationID',
    registrationFields: 'FieldID',
    registrationResponses: 'ResponseID',
    eventSettings: 'EventID',
    eventAssignments: 'AssignmentID',
    users: 'UserID',
    roles: 'RoleKey',
    permissions: 'PermissionKey',
    rolePermissions: 'RolePermissionID',
    settings: 'SettingKey',
    masterData: 'MasterID',
    attendance: 'AttendanceID',
    emailLog: 'LogID',
    auditLog: 'LogID',
    schemaVersion: 'Version'
  },

  /**
   * Column order is a convenience only. All reads and writes resolve columns by
   * header name, so a human may reorder columns without corrupting the data.
   */
  SCHEMAS: {
    events: [
      'EventID', 'Slug', 'EventType', 'Organizer', 'CoOrganizer', 'CoordinatorName',
      'CoordinatorEmail', 'ContactEmail', 'ContactPhone', 'StartDate', 'EndDate',
      'StartTime', 'EndTime', 'TimeZone', 'Mode', 'OnlineMeetingUrl',
      'MeetingUrlVisibility', 'Capacity', 'UnlimitedCapacity', 'RegistrationOpenAt',
      'RegistrationClosedAt', 'Eligibility', 'RegistrationStatusOverride',
      'LifecycleStatus', 'PublishedAt', 'ArchivedAt', 'CreatedBy', 'CreatedAt',
      'UpdatedAt', 'Version'
    ],
    eventTranslations: [
      'TranslationID', 'EventID', 'Language', 'Title', 'Summary', 'Description',
      'Objectives', 'RegistrationInstructions', 'VenueName', 'VenueAddress',
      'MapsUrl', 'Itinerary', 'TargetGroups', 'UpdatedAt'
    ],
    eventResources: [
      'ResourceID', 'EventID', 'Title', 'TitleMY', 'ResourceType', 'DriveFileID',
      'ExternalUrl', 'MimeType', 'FileSize', 'Visibility', 'DisplayOrder',
      'UploadedBy', 'UploadedAt', 'Status'
    ],
    registrations: [
      'RegistrationID', 'EventID', 'ReferenceNo', 'FullName', 'Email',
      'EmailNormalized', 'Phone', 'Category', 'Faculty', 'MatricStaffNo',
      'Remarks', 'PreferredLanguage', 'Status', 'IdempotencyKey',
      'ConfirmationTokenHash', 'TokenExpiresAt', 'ConsentPublicName',
      'EmailStatus', 'Source', 'SubmittedAt', 'UpdatedAt', 'CreatedBy'
    ],
    registrationFields: [
      'FieldID', 'EventID', 'FieldKey', 'LabelEN', 'LabelMY', 'FieldType',
      'Required', 'OptionsJSON', 'HelpEN', 'HelpMY', 'PlaceholderEN',
      'PlaceholderMY', 'DisplayOrder', 'Active', 'UpdatedAt'
    ],
    registrationResponses: [
      'ResponseID', 'RegistrationID', 'EventID', 'FieldID', 'FieldKey', 'Value'
    ],
    eventSettings: [
      'EventID', 'DefaultLanguage', 'ShowPoster', 'ShowParticipantNames',
      'ShowRegistrationCount', 'ShowRemainingSeats', 'ShowClosingDate',
      'ShowMaterials', 'ConfirmEmailEnabled', 'AllowEmailCopy',
      'CalendarEnabled', 'WaitingListEnabled', 'AttendanceEnabled',
      'ConsentPublicNames', 'UpdatedAt'
    ],
    eventAssignments: [
      'AssignmentID', 'EventID', 'UserID', 'AssignmentRole', 'AssignedBy',
      'AssignedAt', 'Status'
    ],
    users: [
      'UserID', 'FullName', 'Email', 'Role', 'Faculty', 'Phone', 'Status',
      'AuthMethod', 'LastLogin', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ],
    roles: [
      'RoleKey', 'NameEN', 'NameMY', 'DescriptionEN', 'DescriptionMY',
      'IsSystem', 'Status', 'UpdatedAt'
    ],
    permissions: ['PermissionKey', 'Category', 'NameEN', 'NameMY'],
    rolePermissions: ['RolePermissionID', 'RoleKey', 'PermissionKey'],
    settings: ['SettingKey', 'SettingValue', 'Description', 'UpdatedBy', 'UpdatedAt'],
    masterData: [
      'MasterID', 'Category', 'Code', 'LabelEN', 'LabelMY', 'SortOrder', 'Active',
      'UpdatedAt'
    ],
    attendance: [
      'AttendanceID', 'RegistrationID', 'EventID', 'Status', 'CheckInAt',
      'RecordedBy', 'RecordedAt', 'Note'
    ],
    emailLog: [
      'LogID', 'Timestamp', 'EventID', 'RegistrationID', 'Template', 'Recipient',
      'Status', 'Error', 'Attempt', 'SentBy'
    ],
    auditLog: [
      'LogID', 'Timestamp', 'ActorID', 'ActorEmail', 'Action', 'EntityType',
      'EntityID', 'Detail'
    ],
    schemaVersion: ['Version', 'AppliedAt', 'AppliedBy', 'Notes']
  },

  DATE_COLUMNS: {
    events: ['StartDate', 'EndDate'],
    eventResources: [],
    registrations: [],
    attendance: [],
    users: [],
    eventsExtra: []
  },

  TIME_COLUMNS: {
    events: ['StartTime', 'EndTime']
  },

  DATETIME_COLUMNS: {
    events: ['RegistrationOpenAt', 'RegistrationClosedAt', 'PublishedAt', 'ArchivedAt', 'CreatedAt', 'UpdatedAt'],
    registrations: ['TokenExpiresAt', 'SubmittedAt', 'UpdatedAt'],
    eventSettings: ['UpdatedAt'],
    eventTranslations: ['UpdatedAt'],
    eventResources: ['UploadedAt'],
    users: ['LastLogin', 'CreatedAt', 'UpdatedAt'],
    eventAssignments: ['AssignedAt'],
    attendance: ['CheckInAt', 'RecordedAt'],
    emailLog: ['Timestamp'],
    auditLog: ['Timestamp'],
    schemaVersion: ['AppliedAt'],
    masterData: ['UpdatedAt'],
    settings: ['UpdatedAt'],
    roles: ['UpdatedAt'],
    registrationFields: ['UpdatedAt']
  },

  NUMBER_COLUMNS: {
    events: ['Capacity', 'Version'],
    eventResources: ['FileSize', 'DisplayOrder'],
    registrationFields: ['DisplayOrder'],
    masterData: ['SortOrder'],
    emailLog: ['Attempt']
  },

  BOOLEAN_COLUMNS: {
    events: ['UnlimitedCapacity'],
    eventSettings: [
      'ShowPoster', 'ShowParticipantNames', 'ShowRegistrationCount',
      'ShowRemainingSeats', 'ShowClosingDate', 'ShowMaterials',
      'ConfirmEmailEnabled', 'AllowEmailCopy', 'CalendarEnabled',
      'WaitingListEnabled', 'AttendanceEnabled', 'ConsentPublicNames'
    ],
    registrationFields: ['Required', 'Active'],
    masterData: ['Active'],
    roles: ['IsSystem'],
    registrations: ['ConsentPublicName'],
    users: []
  },

  DEFAULT_SETTINGS: {
    SystemName: 'GGN Event Management',
    OrganisationName: 'Pusat Pengajian Siswazah (PPS), UniSZA',
    OrganisationShort: 'PPS UniSZA',
    SupportEmail: 'pps@unisza.edu.my',
    SupportPhone: '',
    WebsiteUrl: 'https://www.unisza.edu.my',
    DefaultLanguage: 'en',
    TimeZone: 'Asia/Kuala_Lumpur',
    DefaultEventCapacity: 50,
    DefaultWaitingList: 'true',
    DefaultConfirmationEmail: 'true',
    DefaultCalendarEnabled: 'true',
    DefaultAttendanceEnabled: 'false',
    DefaultShowParticipantNames: 'false',
    DefaultShowRemainingSeats: 'true',
    RegistrationLinkBase: '',
    DriveFolderId: '',
    BrandPrimary: '#26355a',
    BrandAccent: '#b8863b',
    Version: '1.0.0',
    DataRevision: '0'
  },

  ROLES: ['SUPER_ADMIN', 'PPS_ADMIN', 'EVENT_COORDINATOR', 'VIEWER'],

  ROLE_LABELS: {
    SUPER_ADMIN: { en: 'Super Administrator', my: 'Pentadbir Utama' },
    PPS_ADMIN: { en: 'PPS Administrator', my: 'Pentadbir PPS' },
    EVENT_COORDINATOR: { en: 'Event Coordinator', my: 'Penyelaras Program' },
    VIEWER: { en: 'Viewer', my: 'Pemerhati' }
  },

  PERMISSIONS: [
    { key: 'dashboard.view', category: 'Dashboard', en: 'View dashboard', my: 'Lihat papan pemuka' },
    { key: 'event.view', category: 'Events', en: 'View events', my: 'Lihat program' },
    { key: 'event.create', category: 'Events', en: 'Create events', my: 'Cipta program' },
    { key: 'event.edit', category: 'Events', en: 'Edit events', my: 'Sunting program' },
    { key: 'event.publish', category: 'Events', en: 'Publish and close events', my: 'Terbit dan tutup program' },
    { key: 'event.archive', category: 'Events', en: 'Archive and restore events', my: 'Arkib dan pulihkan program' },
    { key: 'event.assign', category: 'Events', en: 'Assign coordinators', my: 'Tetapkan penyelaras' },
    { key: 'field.manage', category: 'Events', en: 'Manage registration forms', my: 'Urus borang pendaftaran' },
    { key: 'registration.view', category: 'Participants', en: 'View participants', my: 'Lihat peserta' },
    { key: 'registration.edit', category: 'Participants', en: 'Edit participants', my: 'Sunting peserta' },
    { key: 'registration.create', category: 'Participants', en: 'Add manual registrations', my: 'Tambah pendaftaran manual' },
    { key: 'registration.cancel', category: 'Participants', en: 'Cancel registrations', my: 'Batal pendaftaran' },
    { key: 'registration.export', category: 'Participants', en: 'Export participant data', my: 'Eksport data peserta' },
    { key: 'attendance.view', category: 'Attendance', en: 'View attendance', my: 'Lihat kehadiran' },
    { key: 'attendance.record', category: 'Attendance', en: 'Record attendance', my: 'Rekod kehadiran' },
    { key: 'resource.view', category: 'Resources', en: 'View resources', my: 'Lihat bahan' },
    { key: 'resource.manage', category: 'Resources', en: 'Manage resources', my: 'Urus bahan' },
    { key: 'report.view', category: 'Reports', en: 'View reports', my: 'Lihat laporan' },
    { key: 'report.export', category: 'Reports', en: 'Export reports', my: 'Eksport laporan' },
    { key: 'notification.send', category: 'Notifications', en: 'Send notifications', my: 'Hantar pemberitahuan' },
    { key: 'user.manage', category: 'Administration', en: 'Manage users', my: 'Urus pengguna' },
    { key: 'role.manage', category: 'Administration', en: 'Manage roles and permissions', my: 'Urus peranan dan kebenaran' },
    { key: 'settings.manage', category: 'Administration', en: 'Manage system settings', my: 'Urus tetapan sistem' },
    { key: 'audit.view', category: 'Administration', en: 'View audit log', my: 'Lihat log audit' }
  ],

  ROLE_CAPABILITIES: {
    SUPER_ADMIN: [
      'dashboard.view', 'event.view', 'event.create', 'event.edit', 'event.publish',
      'event.archive', 'event.assign', 'field.manage', 'registration.view',
      'registration.edit', 'registration.create', 'registration.cancel',
      'registration.export', 'attendance.view', 'attendance.record',
      'resource.view', 'resource.manage', 'report.view', 'report.export',
      'notification.send', 'user.manage', 'role.manage', 'settings.manage',
      'audit.view'
    ],
    PPS_ADMIN: [
      'dashboard.view', 'event.view', 'event.create', 'event.edit', 'event.publish',
      'event.archive', 'field.manage', 'registration.view', 'registration.edit',
      'registration.create', 'registration.cancel', 'registration.export',
      'attendance.view', 'attendance.record', 'resource.view', 'resource.manage',
      'report.view', 'report.export', 'notification.send', 'event.assign', 'audit.view'
    ],
    EVENT_COORDINATOR: [
      'dashboard.view', 'event.view', 'event.edit', 'field.manage',
      'registration.view', 'registration.edit', 'registration.create',
      'registration.cancel', 'registration.export', 'attendance.view',
      'attendance.record', 'resource.view', 'resource.manage', 'report.view',
      'report.export', 'notification.send'
    ],
    VIEWER: [
      'dashboard.view', 'event.view', 'registration.view', 'attendance.view',
      'resource.view', 'report.view'
    ]
  },

  EVENT_STATUSES: ['DRAFT', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED', 'ARCHIVED'],
  REGISTRATION_STATUSES: ['CONFIRMED', 'WAITLIST', 'CANCELLED'],
  ATTENDANCE_STATUSES: ['PRESENT', 'ABSENT', 'NOT_RECORDED'],
  RESOURCE_VISIBILITIES: ['PUBLIC', 'REGISTERED', 'ADMIN'],
  RESOURCE_TYPES: ['POSTER', 'BANNER', 'BOOKLET', 'SLIDES', 'DOCUMENT', 'LINK'],
  EVENT_MODES: ['PHYSICAL', 'ONLINE', 'HYBRID'],
  MEETING_URL_VISIBILITY: ['REGISTERED', 'PUBLIC', 'ADMIN'],
  FIELD_TYPES: [
    'TEXT', 'TEXTAREA', 'EMAIL', 'PHONE', 'NUMBER', 'SELECT', 'RADIO',
    'CHECKBOX', 'DATE'
  ],
  CORE_FIELDS: ['fullName', 'email', 'phone', 'category', 'faculty', 'matricStaffNo', 'remarks'],
  MAX_RESOURCE_BYTES: 25 * 1024 * 1024,
  ALLOWED_RESOURCE_MIME: {
    'image/jpeg': 'JPG',
    'image/png': 'PNG',
    'image/webp': 'WEBP',
    'application/pdf': 'PDF',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    'application/vnd.ms-powerpoint': 'PPT',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'text/html': 'HTML'
  },
  STAFF_DOMAIN: 'unisza.edu.my'
};

/* ------------------------------------------------------------------ helpers */

function getProp_(key) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  return value === null || value === undefined || value === '' ? null : value;
}

function setProp_(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value));
}

function getSpreadsheet_() {
  var id = getProp_('SPREADSHEET_ID');
  if (!id) {
    throw new AppError_(
      'The database is not configured. Set SPREADSHEET_ID in the Apps Script project properties.',
      'CONFIG_MISSING'
    );
  }
  return SpreadsheetApp.openById(id);
}

/**
 * The folder id, tolerating a pasted Drive URL in Script Properties (a very
 * easy mistake when configuring by hand). Returns null when unusable.
 */
function getDriveFolderId_() {
  var raw = getProp_('DRIVE_FOLDER_ID');
  if (!raw) return null;
  return extractDriveFolderId_(raw) || null;
}

function systemDefaultLanguage_() {
  var lang = String(getProp_('SYSTEM_DEFAULT_LANG') || CONFIG.DEFAULT_LANG).toLowerCase();
  return CONFIG.LANGUAGES.indexOf(lang) === -1 ? CONFIG.DEFAULT_LANG : lang;
}

function externalStaffSignInEnabled_() {
  return String(getProp_('EXTERNAL_STAFF_SIGNIN') || '').toLowerCase() === 'true';
}

function ownerViewerEmail_() {
  return String(getProp_('OWNER_VIEWER_EMAIL') || '').trim().toLowerCase();
}

function supportEmail_() {
  return String(getProp_('SUPPORT_EMAIL') || '') || 'pps@unisza.edu.my';
}

/* --------------------------------------------------------------- primitives */

/** An error carrying a stable code and an optional HTTP-like status. */
function AppError_(message, code, details) {
  var err = new Error(message);
  err.name = 'AppError';
  err.code = code || 'ERROR';
  if (details) err.details = details;
  return err;
}

function errorCode_(err) {
  return (err && err.code) || 'ERROR';
}

function nowIso_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss");
}

function todayIso_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function isoDate_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  var text = String(value).trim();
  var match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? match[0] : '';
}

function isoDateTime_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss");
  }
  return String(value).trim();
}

/** Converts a local date/time pair into an absolute instant, honouring the app timezone. */
function zonedInstant_(dateIso, timeText) {
  var date = String(dateIso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  var time = String(timeText || '00:00').trim();
  if (!/^\d{2}:\d{2}/.test(time)) time = '00:00';
  var parts = date.split('-');
  var hm = time.slice(0, 5).split(':');
  var utcGuess = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), Number(hm[0]), Number(hm[1]), 0);
  // Asia/Kuala_Lumpur has a fixed +08:00 offset and no daylight saving time.
  var offsetMinutes = timezoneOffsetMinutes_(new Date(utcGuess));
  return new Date(utcGuess - offsetMinutes * 60000);
}

function timezoneOffsetMinutes_(date) {
  var formatted = Utilities.formatDate(date, CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss");
  var asUtc = Date.parse(formatted + 'Z');
  return Math.round((asUtc - date.getTime()) / 60000);
}

function newId_(prefix) {
  return prefix + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 20).toUpperCase();
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function sha256_(value) {
  var salt = getProp_('TOKEN_SALT');
  if (!salt) {
    salt = Utilities.getUuid();
    setProp_('TOKEN_SALT', salt);
  }
  return Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value) + '|' + salt
  ).map(function (byte) {
    return ('0' + (byte & 0xFF).toString(16)).slice(-2);
  }).join('');
}

function isTrue_(value) {
  if (value === true) return true;
  var text = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1';
}

function toInt_(value, fallback) {
  var n = Number(value);
  if (!isFinite(n)) return fallback;
  return Math.round(n);
}

function slugify_(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function uniqueSlug_(base, existing) {
  var slug = slugify_(base) || 'event';
  var taken = {};
  (existing || []).forEach(function (value) { taken[String(value)] = true; });
  if (!taken[slug]) return slug;
  var n = 2;
  while (taken[slug + '-' + n]) n += 1;
  return slug + '-' + n;
}

function formatDateLong_(dateIso, lang) {
  var date = zonedInstant_(dateIso, '00:00');
  if (!date) return '';
  return Utilities.formatDate(
    date,
    CONFIG.TIMEZONE,
    lang === 'my' ? "d MMMM yyyy" : 'd MMMM yyyy'
  );
}

function escapeCsv_(value) {
  var text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  if (/[",\n\r]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';
  return text;
}
