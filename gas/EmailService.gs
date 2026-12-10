/**
 * EmailService.gs — bilingual transactional mail with an auditable trail.
 *
 * Delivery is best-effort by design: a registration is committed before mail is
 * attempted, so an exhausted quota or a transient Gmail failure never loses a
 * participant's place. Every attempt is written to EmailLog and the outcome is
 * mirrored onto the registration's EmailStatus.
 */

var Email = (function () {
  'use strict';

  var TEMPLATES = {
    confirmation: { en: 'Registration confirmed', my: 'Pendaftaran disahkan' },
    waitlist: { en: 'Added to the waiting list', my: 'Ditambah ke senarai menunggu' },
    reminder: { en: 'Event reminder', my: 'Peringatan program' },
    cancellation: { en: 'Registration cancelled', my: 'Pendaftaran dibatalkan' }
  };

  function deploymentUrl_() {
    try {
      var url = ScriptApp.getService().getUrl();
      if (url) return url;
    } catch (err) {
      // fall through
    }
    return String(getSetting_('RegistrationLinkBase', '') || '');
  }

  function confirmationLink_(token) {
    var base = deploymentUrl_();
    if (!base) return '';
    return base + '?page=confirmation&token=' + encodeURIComponent(token);
  }

  function quotaAvailable_(needed) {
    try {
      return MailApp.getRemainingDailyQuota() >= (needed || 1);
    } catch (err) {
      return true;
    }
  }

  function logAttempt_(details) {
    try {
      insertRecord_('emailLog', {
        LogID: newId_('EML'),
        Timestamp: nowIso_(),
        EventID: details.eventID || '',
        RegistrationID: details.registrationID || '',
        Template: details.template || '',
        Recipient: details.recipient || '',
        Status: details.status || '',
        Error: String(details.error || '').slice(0, 500),
        Attempt: details.attempt || 1,
        SentBy: details.sentBy || 'SYSTEM'
      });
    } catch (err) {
      console.warn('Email log write failed: ' + err.message);
    }
  }

  function setRegistrationEmailStatus_(registrationID, status) {
    if (!registrationID) return;
    try {
      var record = getRecord_('registrations', registrationID);
      if (record) updateRecord_('registrations', registrationID, { EmailStatus: status, UpdatedAt: nowIso_() });
    } catch (err) {
      console.warn('Email status update failed: ' + err.message);
    }
  }

  function formatDateRange_(event, lang) {
    var start = event.StartDate || '';
    var end = event.EndDate || start;
    var months = lang === 'my'
      ? ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember']
      : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var days = lang === 'my'
      ? ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu']
      : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    function parse(iso) {
      var parts = String(iso).split('-');
      var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
      return { day: days[date.getUTCDay()], date: Number(parts[2]), month: months[Number(parts[1]) - 1], year: parts[0] };
    }
    if (!start) return '';
    var a = parse(start);
    if (!end || end === start) {
      return a.day + ', ' + a.date + ' ' + a.month + ' ' + a.year;
    }
    var b = parse(end);
    if (a.month === b.month && a.year === b.year) {
      return a.date + '–' + b.date + ' ' + a.month + ' ' + a.year;
    }
    return a.date + ' ' + a.month + ' ' + a.year + ' – ' + b.date + ' ' + b.month + ' ' + b.year;
  }

  function templateCopy_(lang, kind, data) {
    var isMy = lang === 'my';
    var title = data.status === 'WAITLIST' ? TEMPLATES.waitlist : TEMPLATES[kind] || TEMPLATES.confirmation;
    var t = {
      subjectPrefix: isMy ? '[PPS UniSZA] ' : '[PPS UniSZA] ',
      subject: isMy ? title.my + ' — ' + data.eventTitle : title.en + ' — ' + data.eventTitle,
      greeting: isMy ? 'Salam sejahtera' : 'Dear',
      introConfirmed: isMy
        ? 'Pendaftaran anda untuk program berikut telah disahkan.'
        : 'Your registration for the following programme has been confirmed.',
      introWaitlist: isMy
        ? 'Anda telah dimasukkan ke senarai menunggu untuk program berikut. Kami akan menghubungi anda jika tempat tersedia.'
        : 'You have been added to the waiting list for the following programme. We will contact you if a place becomes available.',
      reference: isMy ? 'Nombor rujukan' : 'Reference number',
      programme: isMy ? 'Program' : 'Programme',
      when: isMy ? 'Tarikh & masa' : 'Date & time',
      venue: isMy ? 'Tempat' : 'Venue',
      mode: isMy ? 'Mod' : 'Mode',
      organiser: isMy ? 'Penganjur' : 'Organiser',
      contact: isMy ? 'Hubungan' : 'Contact',
      status: isMy ? 'Status pendaftaran' : 'Registration status',
      confirmed: isMy ? 'Disahkan' : 'Confirmed',
      waitlisted: isMy ? 'Senarai menunggu' : 'Waiting list',
      cta: isMy ? 'Lihat pengesahan pendaftaran' : 'View your registration',
      calendar: isMy ? 'Tambah ke Kalendar Google' : 'Add to Google Calendar',
      savePdf: isMy ? 'Simpan e-mel ini sebagai bukti pendaftaran.' : 'Keep this email as proof of registration.',
      help: isMy ? 'Jika anda mempunyai sebarang pertanyaan, sila hubungi penganjur.' : 'If you have any questions, please contact the organiser.',
      footer: isMy
        ? 'E-mel ini dijana secara automatik oleh sistem pengurusan program Pusat Pengajian Siswazah, UniSZA.'
        : 'This email was generated automatically by the Graduate School event management system, UniSZA.',
      modePhysical: isMy ? 'Bersemuka' : 'In person',
      modeOnline: isMy ? 'Dalam talian' : 'Online',
      modeHybrid: isMy ? 'Hibrid' : 'Hybrid'
    };
    t.title = data.status === 'WAITLIST' ? title.my : title.en;
    if (isMy) t.title = data.status === 'WAITLIST' ? title.my : (kind === 'confirmation' ? TEMPLATES.confirmation.my : title.my);
    else t.title = data.status === 'WAITLIST' ? title.en : (kind === 'confirmation' ? TEMPLATES.confirmation.en : title.en);
    return t;
  }

  function modeLabel_(mode, lang) {
    var map = {
      PHYSICAL: { en: 'In person', my: 'Bersemuka' },
      ONLINE: { en: 'Online', my: 'Dalam talian' },
      HYBRID: { en: 'Hybrid', my: 'Hibrid' }
    };
    var entry = map[String(mode || '').toUpperCase()] || map.PHYSICAL;
    return lang === 'my' ? entry.my : entry.en;
  }

  function renderHtml_(copy, data, lang) {
    var primary = getSetting_('BrandPrimary', '#26355a');
    var accent = getSetting_('BrandAccent', '#b8863b');
    var link = data.confirmationLink || '';
    var calendarUrl = data.calendarUrl || '';
    var rows = [
      [copy.reference, '<strong style="font-family:monospace;font-size:15px">' + escapeHtml_(data.referenceNo) + '</strong>'],
      [copy.programme, escapeHtml_(data.eventTitle)],
      [copy.when, escapeHtml_(data.when)],
      [copy.venue, escapeHtml_(data.venue || '—')],
      [copy.mode, escapeHtml_(modeLabel_(data.mode, lang))],
      [copy.organiser, escapeHtml_(data.organizer || '')],
      [copy.status, data.status === 'WAITLIST'
        ? '<span style="color:' + accent + ';font-weight:600">' + escapeHtml_(copy.waitlisted) + '</span>'
        : '<span style="color:#1e7a56;font-weight:600">' + escapeHtml_(copy.confirmed) + '</span>']
    ].map(function (row) {
      return '<tr>' +
        '<td style="padding:10px 14px;border-bottom:1px solid #e8ebf2;color:#5b6478;font-size:13px;width:38%">' + escapeHtml_(row[0]) + '</td>' +
        '<td style="padding:10px 14px;border-bottom:1px solid #e8ebf2;color:#1a2233;font-size:14px">' + row[1] + '</td>' +
        '</tr>';
    }).join('');

    return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
      '<body style="margin:0;padding:0;background:#f4f6fa;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fa;padding:24px 12px">' +
      '<tr><td align="center">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e3e7f0">' +
      '<tr><td style="background:' + primary + ';padding:22px 26px">' +
      '<div style="color:#c9d2e6;font-size:11px;letter-spacing:2px;text-transform:uppercase">UniSZA · Pusat Pengajian Siswazah</div>' +
      '<div style="color:#ffffff;font-size:19px;font-weight:600;margin-top:6px">' + escapeHtml_(copy.title) + '</div>' +
      '</td></tr>' +
      '<tr><td style="padding:26px">' +
      '<p style="margin:0 0 14px;color:#1a2233;font-size:15px">' + escapeHtml_(copy.greeting) + ' ' + escapeHtml_(data.fullName) + ',</p>' +
      '<p style="margin:0 0 20px;color:#46506a;font-size:14px;line-height:1.6">' +
      escapeHtml_(data.status === 'WAITLIST' ? copy.introWaitlist : copy.introConfirmed) + '</p>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8ebf2;border-radius:10px;overflow:hidden">' + rows + '</table>' +
      (link ? '<div style="margin:24px 0 8px"><a href="' + link + '" style="display:inline-block;background:' + primary + ';color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:14px;font-weight:600">' + escapeHtml_(copy.cta) + '</a></div>' : '') +
      (calendarUrl ? '<div style="margin:10px 0 4px"><a href="' + calendarUrl + '" style="color:' + primary + ';font-size:13px">' + escapeHtml_(copy.calendar) + '</a></div>' : '') +
      '<p style="margin:22px 0 0;color:#7b8499;font-size:12px;line-height:1.6">' + escapeHtml_(copy.savePdf) + '<br>' + escapeHtml_(copy.help) + '</p>' +
      '<p style="margin:16px 0 0;color:#7b8499;font-size:12px">' + escapeHtml_(data.organizer || '') +
      (data.contactEmail ? ' · <a href="mailto:' + escapeHtml_(data.contactEmail) + '" style="color:' + primary + '">' + escapeHtml_(data.contactEmail) + '</a>' : '') +
      (data.contactPhone ? ' · ' + escapeHtml_(data.contactPhone) : '') + '</p>' +
      '</td></tr>' +
      '<tr><td style="background:#f8f9fc;padding:16px 26px;color:#98a1b3;font-size:11px;line-height:1.6">' + escapeHtml_(copy.footer) + '</td></tr>' +
      '</table></td></tr></table></body></html>';
  }

  function renderText_(copy, data) {
    return copy.greeting + ' ' + data.fullName + ',\n\n' +
      (data.status === 'WAITLIST' ? copy.introWaitlist : copy.introConfirmed) + '\n\n' +
      copy.reference + ': ' + data.referenceNo + '\n' +
      copy.programme + ': ' + data.eventTitle + '\n' +
      copy.when + ': ' + data.when + '\n' +
      copy.venue + ': ' + (data.venue || '-') + '\n' +
      copy.mode + ': ' + modeLabel_(data.mode, 'en') + '\n' +
      copy.organiser + ': ' + (data.organizer || '') + '\n' +
      copy.status + ': ' + (data.status === 'WAITLIST' ? 'Waiting list' : 'Confirmed') + '\n\n' +
      (data.confirmationLink ? copy.cta + ': ' + data.confirmationLink + '\n\n' : '') +
      copy.footer + '\n';
  }

  function sendRegistrationConfirmation(outcome) {
    var data = buildMessageData_(outcome);
    if (!data.email) return { status: 'SKIPPED' };

    var lang = assertLanguage_(data.language);
    var copy = templateCopy_(lang, 'confirmation', data);
    var result;
    try {
      if (!quotaAvailable_(1)) throw new AppError_('The daily email quota has been reached.', 'MAIL_QUOTA');
      MailApp.sendEmail({
        to: data.email,
        name: CONFIG.ORGANISATION_SHORT,
        replyTo: data.contactEmail || supportEmail_(),
        subject: copy.subject,
        htmlBody: renderHtml_(copy, data, lang),
        body: renderText_(copy, data)
      });
      result = { status: 'SENT', error: '' };
    } catch (err) {
      var message = String(err && err.message ? err.message : err);
      var quota = /quota|limit exceeded/i.test(message) || (err && err.code === 'MAIL_QUOTA');
      result = { status: quota ? 'QUOTA' : 'FAILED', error: message };
      logAttempt_({
        eventID: data.eventID,
        registrationID: data.registrationID,
        template: 'confirmation',
        recipient: data.email,
        status: result.status,
        error: message,
        sentBy: data.sentBy
      });
      setRegistrationEmailStatus_(data.registrationID, result.status);
      throw new AppError_(
        quota ? 'The daily email quota has been reached. The registration was still saved.' : 'The email could not be sent. The registration was still saved.',
        quota ? 'MAIL_QUOTA' : 'MAIL_FAILED'
      );
    }

    logAttempt_({
      eventID: data.eventID,
      registrationID: data.registrationID,
      template: 'confirmation',
      recipient: data.email,
      status: result.status,
      error: '',
      sentBy: data.sentBy
    });
    setRegistrationEmailStatus_(data.registrationID, result.status);
    return result;
  }

  function buildMessageData_(outcome) {
    var event = outcome.event || {};
    var translation = pickTranslation_(
      translationsIndex_(loadEventContext_()),
      event.EventID,
      outcome.language,
      outcome.language === 'en' ? 'my' : 'en'
    );
    return {
      registrationID: outcome.registrationID || '',
      eventID: event.EventID || '',
      referenceNo: outcome.referenceNo || '',
      fullName: outcome.fullName || '',
      email: outcome.email || '',
      language: outcome.language || 'en',
      status: outcome.status || 'CONFIRMED',
      eventTitle: translation.title || event.Slug || '',
      when: formatDateRange_(event, outcome.language) + ' · ' + (event.StartTime || '') + '–' + (event.EndTime || '') + ' (' + CONFIG.TIMEZONE + ')',
      venue: translation.venueName || (String(event.Mode).toUpperCase() === 'ONLINE' ? 'Online' : ''),
      mode: event.Mode || 'PHYSICAL',
      organizer: event.Organizer || '',
      contactEmail: event.ContactEmail || '',
      contactPhone: event.ContactPhone || '',
      confirmationLink: outcome.token ? confirmationLink_(outcome.token) : '',
      calendarUrl: googleCalendarUrl_(event, translation) || '',
      sentBy: outcome.sentBy || 'SYSTEM'
    };
  }

  function sendReminder(session, input) {
    var registrationID = String((input && input.registrationID) || '');
    var record = getRecord_('registrations', registrationID);
    if (!record) throw new AppError_('Registration not found.', 'NOT_FOUND');
    var context = loadEventContext_();
    if (!Perm.canEventCapability(session, context, record.EventID, 'notification.send')) {
      throw new AppError_('Your role cannot send notifications for this event.', 'FORBIDDEN');
    }
    var event = mapById_(context.events, 'EventID')[String(record.EventID)];
    var language = assertLanguage_((input && input.language) || record.PreferredLanguage || 'en');
    var copy = templateCopy_(language, 'reminder', { eventTitle: '', status: record.Status });
    var translation = pickTranslation_(translationsIndex_(context), event.EventID, language, 'en');
    var data = {
      registrationID: registrationID,
      eventID: event.EventID,
      referenceNo: record.ReferenceNo,
      fullName: record.FullName,
      email: record.Email,
      language: language,
      status: record.Status,
      eventTitle: translation.title,
      when: formatDateRange_(event, language) + ' · ' + event.StartTime + '–' + event.EndTime,
      venue: translation.venueName,
      mode: event.Mode,
      organizer: event.Organizer,
      contactEmail: event.ContactEmail,
      contactPhone: event.ContactPhone,
      confirmationLink: '',
      calendarUrl: googleCalendarUrl_(event, translation) || ''
    };
    var subject = language === 'my'
      ? 'Peringatan program: ' + translation.title
      : 'Programme reminder: ' + translation.title;

    if (!quotaAvailable_(1)) throw new AppError_('The daily email quota has been reached.', 'MAIL_QUOTA');
    try {
      MailApp.sendEmail({
        to: record.Email,
        name: CONFIG.ORGANISATION_SHORT,
        replyTo: event.ContactEmail || supportEmail_(),
        subject: subject,
        htmlBody: renderHtml_(copy, data, language),
        body: renderText_(copy, data)
      });
    } catch (err) {
      logAttempt_({ eventID: event.EventID, registrationID: registrationID, template: 'reminder', recipient: record.Email, status: 'FAILED', error: err.message, sentBy: session.userID });
      throw new AppError_('The reminder could not be sent: ' + err.message, 'MAIL_FAILED');
    }
    logAttempt_({ eventID: event.EventID, registrationID: registrationID, template: 'reminder', recipient: record.Email, status: 'SENT', sentBy: session.userID });
    return { sent: true, to: maskEmail_(record.Email) };
  }

  function quotaStatus() {
    try {
      return { remaining: MailApp.getRemainingDailyQuota(), available: MailApp.getRemainingDailyQuota() > 0 };
    } catch (err) {
      return { remaining: null, available: true, error: String(err.message || err) };
    }
  }

  return {
    sendRegistrationConfirmation: sendRegistrationConfirmation,
    sendReminder: sendReminder,
    quotaStatus: quotaStatus,
    confirmationLink: confirmationLink_,
    formatDateRange: formatDateRange_,
    logAttempt: logAttempt_,
    modeLabel: modeLabel_
  };
})();

/** Operator-only mail test, run from the Apps Script editor. */
function sendTestEmail() {
  var to = '';
  try { to = String(Session.getEffectiveUser().getEmail() || ''); } catch (err) { to = ''; }
  if (!to) throw new Error('The effective account is unavailable.');
  MailApp.sendEmail({
    to: to,
    name: CONFIG.ORGANISATION_SHORT,
    subject: CONFIG.SYSTEM_SHORT + ' mail delivery test',
    body: 'Mail delivery from ' + CONFIG.SYSTEM_NAME + ' works.\n\nThis message was sent because sendTestEmail ran in the Apps Script editor.'
  });
  return { ok: true, to: to, remainingQuota: MailApp.getRemainingDailyQuota() };
}
