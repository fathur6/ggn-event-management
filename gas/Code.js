/**
 * Code.js — web app entry point and page routing.
 *
 * Routes
 *   /exec                                    administrative portal (default)
 *   /exec?page=admin                         administrative portal
 *   /exec?page=events                        public list of open events
 *   /exec?page=register&event=EVENT_SLUG     public registration page
 *   /exec?page=confirmation&token=TOKEN      private registration confirmation
 *
 * The administrative route resolves the viewer's identity on the server before
 * any HTML is rendered, so an unverified browser never receives the portal
 * shell, its scripts or its navigation.
 */

function doGet(e) {
  var params = (e && e.parameter) || {};
  var page = String(params.page || '').toLowerCase();
  var language = String(params.lang || '').toLowerCase();
  if (params.token) __REQUEST_TOKEN = String(params.token);

  try {
    if (page === 'register') return renderPublicEvent_(params.event, language, params.preview);
    if (page === 'confirmation') return renderPublicConfirmation_(params.token, language);
    if (page === 'events') return renderPublicList_(language);
    return renderAdminPortal_(params);
  } catch (err) {
    if (errorCode_(err) === 'SCHEMA_MISSING') return renderSetupRequired_();
    return renderErrorPage_(err);
  }
}

/**
 * Shown when the workbook has not been initialised yet. Deliberately generic:
 * a participant must not learn anything about the deployment from an error.
 */
function renderSetupRequired_() {
  var lang = systemDefaultLanguage_();
  var template = HtmlService.createTemplateFromFile('PublicMessage');
  template.code = 'SETUP_REQUIRED';
  template.heading = lang === 'my' ? 'Sistem sedang disediakan' : 'The system is being set up';
  template.safeMessage = lang === 'my'
    ? 'Pendaftaran belum dibuka. Sila cuba lagi sebentar lagi atau hubungi Pusat Pengajian Siswazah.'
    : 'Registration is not open yet. Please try again shortly or contact the Graduate School.';
  template.language = lang;
  try { template.branding = publicBranding_(); } catch (err) {
    template.branding = { systemName: CONFIG.SYSTEM_NAME, organisation: CONFIG.ORGANISATION, supportEmail: 'pps@unisza.edu.my' };
  }
  template.backLabel = '';
  template.brandedFooter = 'Pusat Pengajian Siswazah, Universiti Sultan Zainal Abidin';
  template.returnUrl = '';
  return applyShell_(template.evaluate(), CONFIG.SYSTEM_NAME);
}

function serviceUrl_() {
  try {
    return String(ScriptApp.getService().getUrl() || '');
  } catch (err) {
    return '';
  }
}

/**
 * Template helper. HtmlService evaluates `<?!= include('Styles') ?>` inside the
 * template scope, so the function must be named exactly `include`. The
 * underscore variant is kept for server-side callers.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function include_(filename) {
  return include(filename);
}

function jsonForScript_(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function applyShell_(output, title) {
  // Only the viewport meta may be added through the API; Apps Script rejects
  // other names (theme-color) with "not allowed in this context". Those live in
  // the HTML templates instead.
  return output
    .setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* ------------------------------------------------------------------- admin */

function renderAdminPortal_(params) {
  var session;
  try {
    session = getSession_({ recordLogin: true });
  } catch (err) {
    return renderAccessPage_(err, params);
  }

  var settings = getSettings_();
  var boot = {
    mode: 'admin',
    page: 'admin',
    session: {
      userID: session.userID,
      fullName: session.fullName,
      email: session.email,
      role: session.role,
      faculty: session.faculty,
      authMethod: session.authMethod,
      capabilities: session.capabilities
    },
    navigation: Perm.navigationFor(session),
    branding: {
      systemName: settings.SystemName,
      organisation: settings.OrganisationName,
      organisationShort: settings.OrganisationShort,
      supportEmail: settings.SupportEmail,
      website: settings.WebsiteUrl,
      primary: settings.BrandPrimary,
      accent: settings.BrandAccent,
      version: CONFIG.VERSION
    },
    defaults: {
      language: systemDefaultLanguage_(),
      timezone: CONFIG.TIMEZONE
    },
    publicBaseUrl: serviceUrl_(),
    options: {
      eventTypes: masterLabels_(readTable_('masterData'), 'EVENT_TYPE', systemDefaultLanguage_()),
      categories: masterLabels_(readTable_('masterData'), 'PARTICIPANT_CATEGORY', systemDefaultLanguage_()),
      faculties: masterLabels_(readTable_('masterData'), 'FACULTY', systemDefaultLanguage_()),
      targetGroups: masterLabels_(readTable_('masterData'), 'TARGET_GROUP', systemDefaultLanguage_()),
      fieldTypes: CONFIG.FIELD_TYPES,
      modes: CONFIG.EVENT_MODES,
      resourceTypes: CONFIG.RESOURCE_TYPES,
      visibilities: CONFIG.RESOURCE_VISIBILITIES,
      statuses: CONFIG.EVENT_STATUSES
    },
    initialRoute: String(params.section || 'dashboard'),
    externalToken: session.authMethod === 'TOKEN' ? String(params.token || '') : '',
    externalSignInEnabled: externalStaffSignInEnabled_(),
    revision: getRevision_(),
    serverTime: nowIso_()
  };

  var template = HtmlService.createTemplateFromFile('AdminIndex');
  template.bootJson = jsonForScript_(boot);
  template.appTitle = settings.SystemName + ' · ' + CONFIG.ORGANISATION_SHORT;
  var output = template.evaluate();
  return applyShell_(output, settings.SystemName + ' · PPS UniSZA');
}

function renderAccessPage_(err, params) {
  var identity = viewerIdentity_();
  var code = errorCode_(err);
  var signInUrl = '';
  try {
    var base = ScriptApp.getService().getUrl();
    if (base) {
      signInUrl = 'https://accounts.google.com/AccountChooser?continue=' + encodeURIComponent(base);
    }
  } catch (ignore) {
    signInUrl = '';
  }

  var titles = {
    OWNER_ACCOUNT: 'Deployment owner account',
    NOT_REGISTERED: 'Account not registered',
    INACTIVE: 'Account inactive',
    IDENTITY_UNAVAILABLE: 'Google identity not available',
    UNAUTHENTICATED: 'Sign-in required'
  };
  var base = '';
  try { base = ScriptApp.getService().getUrl() || ''; } catch (ignore) { base = ''; }

  var template = HtmlService.createTemplateFromFile('AccessDenied');
  template.reason = escapeHtml_(code);
  template.reasonTitle = escapeHtml_(titles[code] || 'Access restricted');
  template.message = escapeHtml_(String(err && err.message ? err.message : err));
  template.signedInAs = escapeHtml_(identity.email || '');
  template.signInUrl = signInUrl;
  template.ownerAccount = !!identity.email && identity.email === ownerViewerEmail_();
  template.externalSignInEnabled = externalStaffSignInEnabled_();
  template.supportEmail = escapeHtml_(supportEmail_());
  template.publicUrl = escapeHtml_(base ? base + '?page=events' : '');
  template.portalUrl = escapeHtml_(base);
  var output = template.evaluate();
  return applyShell_(output, CONFIG.SYSTEM_NAME + ' · Access');
}

/* ------------------------------------------------------------------ public */

function renderPublicEvent_(slug, language, preview) {
  var data;
  var isPreview = String(preview || '') === '1' || String(preview || '').toLowerCase() === 'true';
  try {
    if (isPreview) {
      var session = getSession_();
      var context = loadEventContext_();
      var event = (context.events || []).filter(function (row) {
        return String(row.Slug || '').toLowerCase() === String(slug || '').trim().toLowerCase();
      })[0];
      if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
      if (!Perm.canViewEvent(session, context, event.EventID)) {
        throw new AppError_('Your account cannot preview this event.', 'FORBIDDEN');
      }
      data = publicEvent_(slug, language, { allowUnpublished: true });
    } else {
      data = publicEvent_(slug, language);
    }
  } catch (err) {
    if (errorCode_(err) === 'SCHEMA_MISSING') return renderSetupRequired_();
    return renderPublicMessage_(errorCode_(err), err.message, language);
  }
  var boot = {
    mode: 'public',
    page: 'register',
    preview: !!data.preview,
    event: data,
    branding: publicBranding_(),
    languages: CONFIG.LANGUAGES,
    language: data.language,
    publicBaseUrl: serviceUrl_(),
    serverTime: nowIso_()
  };
  var template = HtmlService.createTemplateFromFile('PublicIndex');
  template.bootJson = jsonForScript_(boot);
  template.appTitle = (data.event.title || 'Event') + ' · PPS UniSZA';
  return applyShell_(template.evaluate(), (data.event.title || 'Event registration') + ' · PPS UniSZA');
}

function renderPublicConfirmation_(token, language) {
  var data;
  try {
    data = confirmationByToken_(token);
  } catch (err) {
    return renderPublicMessage_(errorCode_(err), err.message, language);
  }
  var boot = {
    mode: 'public',
    page: 'confirmation',
    confirmation: data,
    token: token,
    branding: publicBranding_(),
    languages: CONFIG.LANGUAGES,
    language: data.language,
    publicBaseUrl: serviceUrl_(),
    serverTime: nowIso_()
  };
  var template = HtmlService.createTemplateFromFile('PublicIndex');
  template.bootJson = jsonForScript_(boot);
  template.appTitle = 'Registration confirmation · PPS UniSZA';
  return applyShell_(template.evaluate(), 'Registration confirmation · PPS UniSZA');
}

function renderPublicList_(language) {
  var boot = {
    mode: 'public',
    page: 'list',
    events: [],
    branding: publicBranding_(),
    languages: CONFIG.LANGUAGES,
    language: language || systemDefaultLanguage_(),
    publicBaseUrl: serviceUrl_(),
    serverTime: nowIso_()
  };
  try {
    boot.events = publicEventList_();
  } catch (err) {
    boot.error = String(err && err.message ? err.message : err);
  }
  var template = HtmlService.createTemplateFromFile('PublicIndex');
  template.bootJson = jsonForScript_(boot);
  template.appTitle = 'Events · PPS UniSZA';
  return applyShell_(template.evaluate(), 'Events · PPS UniSZA');
}

function renderPublicMessage_(code, message, language) {
  var lang = assertLanguage_(language || systemDefaultLanguage_());
  var headings = {
    NOT_FOUND: lang === 'my' ? 'Program ini tidak tersedia' : 'This event is not available',
    INVALID_TOKEN: lang === 'my' ? 'Pautan pengesahan tidak sah' : 'This confirmation link is not valid',
    EXPIRED_TOKEN: lang === 'my' ? 'Pautan pengesahan telah tamat' : 'This confirmation link has expired'
  };
  var branding = publicBranding_();
  var template = HtmlService.createTemplateFromFile('PublicMessage');
  template.code = escapeHtml_(code || 'ERROR');
  template.heading = escapeHtml_(headings[code] || (lang === 'my' ? 'Program tidak tersedia' : 'Event not available'));
  template.safeMessage = escapeHtml_(String(message || ''));
  template.language = lang;
  template.branding = branding;
  template.backLabel = lang === 'my' ? 'Lihat program akan datang' : 'See upcoming programmes';
  template.brandedFooter = escapeHtml_('Pusat Pengajian Siswazah, Universiti Sultan Zainal Abidin');
  template.returnUrl = (function () {
    try {
      var base = ScriptApp.getService().getUrl();
      return base ? escapeHtml_(base + '?page=events' + (lang === 'my' ? '&lang=my' : '')) : '';
    } catch (err) {
      return '';
    }
  })();
  return applyShell_(template.evaluate(), 'PPS UniSZA · Events');
}

function renderErrorPage_(err) {
  var lang = systemDefaultLanguage_();
  var template = HtmlService.createTemplateFromFile('PublicMessage');
  template.code = escapeHtml_(errorCode_(err));
  template.heading = lang === 'my' ? 'Ada sesuatu yang tidak kena' : 'Something went wrong';
  template.safeMessage = lang === 'my'
    ? 'Halaman ini tidak dapat dimuatkan. Sila cuba lagi atau hubungi Pusat Pengajian Siswazah.'
    : 'This page could not be loaded. Please try again or contact the Graduate School.';
  template.language = lang;
  try { template.branding = publicBranding_(); } catch (e) {
    template.branding = { systemName: CONFIG.SYSTEM_NAME, organisation: CONFIG.ORGANISATION, supportEmail: 'pps@unisza.edu.my' };
  }
  template.backLabel = lang === 'my' ? 'Kembali' : 'Go back';
  template.brandedFooter = 'Pusat Pengajian Siswazah, Universiti Sultan Zainal Abidin';
  template.returnUrl = (function () {
    try {
      var base = ScriptApp.getService().getUrl();
      return base ? escapeHtml_(base + '?page=events') : '';
    } catch (e) { return ''; }
  })();
  return applyShell_(template.evaluate(), CONFIG.SYSTEM_NAME);
}

/* ------------------------------------------------------- editor utilities */

/** Shows where the web app is deployed; run from the Apps Script editor. */
function getDeploymentInfo() {
  return {
    webAppUrl: ScriptApp.getService().getUrl(),
    spreadsheetId: getProp_('SPREADSHEET_ID'),
    driveFolderId: getDriveFolderId_(),
    systemDefaultLanguage: systemDefaultLanguage_(),
    externalStaffSignIn: externalStaffSignInEnabled_(),
    ownerViewerConfigured: !!ownerViewerEmail_(),
    version: CONFIG.VERSION
  };
}

function doPost(e) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: false, error: 'This web app only accepts GET requests.' }))
    .setMimeType(ContentService.MimeType.JSON);
}
