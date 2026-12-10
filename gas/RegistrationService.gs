/**
 * RegistrationService.gs — the registration engine.
 *
 * The public path is deliberately paranoid:
 *  1. validate the event and window,
 *  2. validate every answer against the event's own form definition,
 *  3. check the idempotency key and duplicate email,
 *  4. recount confirmed seats *inside* the lock,
 *  5. insert, then release the lock,
 *  6. send mail outside the lock so a mail failure cannot undo a registration.
 *
 * Confirmation links carry a 256-bit token. Only its SHA-256 hash is stored, so
 * the spreadsheet never holds a usable link to somebody's registration.
 */

var REGISTRATION_TOKEN_DAYS = 90;

function registerPublic_(payload) {
  var input = payload || {};
  var slug = String(input.slug || '').trim().toLowerCase();
  var lang = assertLanguage_(input.language);
  var idempotencyKey = String(input.idempotencyKey || '').trim();
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(idempotencyKey)) {
    idempotencyKey = 'srv-' + Utilities.getUuid();
  }
  var answers = input.answers || {};
  if (!slug) throw new AppError_('Event not found.', 'NOT_FOUND');

  rateLimitRegistration_(answers.email);

  var outcome = withLock_(function () {
    var context = loadEventContext_();
    var event = (context.events || []).filter(function (row) {
      return String(row.Slug || '').toLowerCase() === slug;
    })[0];
    if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

    var storedStatus = String(event.LifecycleStatus || '').toUpperCase();
    if (storedStatus !== 'PUBLISHED') {
      throw new AppError_('Registration for this event is not available.', 'NOT_OPEN');
    }

    var settings = serialiseEventSettings_(settingsIndex_(context)[String(event.EventID)]);
    var fields = (context.fields || []).filter(function (field) {
      return String(field.EventID) === String(event.EventID) && isTrue_(field.Active);
    }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });

    var clean = validateAnswers_(context, event, fields, answers, lang);

    var registrations = (context.registrations || []).filter(function (row) {
      return String(row.EventID) === String(event.EventID);
    });

    // Idempotent replay: a double click returns the same committed record.
    var replay = registrations.filter(function (row) {
      return String(row.IdempotencyKey || '') === idempotencyKey;
    })[0];
    if (replay) {
      return finishRegistration_(replay, event, lang, settings, { replayed: true, newToken: true });
    }

    var duplicate = registrations.filter(function (row) {
      return String(row.EmailNormalized || '').toLowerCase() === clean.email &&
        String(row.Status || '').toUpperCase() !== 'CANCELLED';
    })[0];
    if (duplicate) {
      throw new AppError_(
        'This email address is already registered for this event. Check your confirmation email, or contact the organiser.',
        'DUPLICATE'
      );
    }

    var confirmed = registrations.filter(function (row) {
      return String(row.Status || '').toUpperCase() === 'CONFIRMED';
    }).length;
    var state = registrationState_(event, confirmed);
    if (state.status === 'NOT_OPEN') {
      throw new AppError_('Registration has not opened yet for this event.', 'NOT_OPEN');
    }
    if (state.status === 'CLOSED') {
      throw new AppError_('Registration for this event has closed.', 'CLOSED');
    }

    var waiting = false;
    if (state.status === 'FULL') {
      if (!settings.WaitingListEnabled) {
        throw new AppError_('This event has reached its maximum capacity.', 'FULL');
      }
      waiting = true;
    }

    var cancelled = registrations.filter(function (row) {
      return String(row.EmailNormalized || '').toLowerCase() === clean.email &&
        String(row.Status || '').toUpperCase() === 'CANCELLED';
    })[0];

    var now = nowIso_();
    var token = newToken_();
    var tokenHash = sha256_(token);
    var reference = cancelled && cancelled.ReferenceNo ? cancelled.ReferenceNo : makeReference_(event);

    var record = {
      EventID: event.EventID,
      ReferenceNo: reference,
      FullName: clean.fullName,
      Email: clean.emailRaw,
      EmailNormalized: clean.email,
      Phone: clean.phone,
      Category: clean.category,
      Faculty: clean.faculty,
      MatricStaffNo: clean.matricStaffNo,
      Remarks: clean.remarks,
      PreferredLanguage: lang,
      Status: waiting ? 'WAITLIST' : 'CONFIRMED',
      IdempotencyKey: idempotencyKey,
      ConfirmationTokenHash: tokenHash,
      TokenExpiresAt: tokenExpiry_(),
      ConsentPublicName: !!input.consentPublicName,
      EmailStatus: 'PENDING',
      Source: input.source === 'ADMIN' ? 'ADMIN' : 'PUBLIC',
      SubmittedAt: cancelled ? cancelled.SubmittedAt : now,
      UpdatedAt: now,
      CreatedBy: 'PUBLIC'
    };

    var registrationID;
    if (cancelled) {
      registrationID = cancelled.RegistrationID;
      updateRecord_('registrations', registrationID, record);
      replaceResponses_(registrationID, event.EventID, fields, clean, now);
      audit_({ userID: 'PUBLIC', email: '' }, 'REGISTRATION_REVIVED', 'REGISTRATION', registrationID, null, null);
    } else {
      registrationID = newId_('REG');
      record.RegistrationID = registrationID;
      insertRecord_('registrations', record);
      insertResponses_(registrationID, event.EventID, fields, clean, now);
      audit_({ userID: 'PUBLIC', email: '' }, 'REGISTRATION_CREATE', 'REGISTRATION', registrationID, null, null);
    }

    bumpRevision_('PUBLIC');
    return {
      registrationID: registrationID,
      referenceNo: reference,
      token: token,
      status: record.Status,
      waitingList: waiting,
      event: event,
      language: lang,
      settings: settings,
      fullName: clean.fullName,
      email: clean.emailRaw,
      replayed: false
    };
  });

  var response = publicConfirmationPayload_(outcome, lang);

  // Non-critical side effects happen after the lock is released.
  if (outcome.settings.ConfirmEmailEnabled) {
    try {
      Email.sendRegistrationConfirmation(outcome);
    } catch (mailError) {
      console.warn('Confirmation mail failed: ' + (mailError && mailError.message ? mailError.message : mailError));
    }
  }

  return response;
}

function finishRegistration_(registration, event, lang, settings, options) {
  var token = newToken_();
  var patch = {
    ConfirmationTokenHash: sha256_(token),
    TokenExpiresAt: tokenExpiry_(),
    UpdatedAt: nowIso_()
  };
  if (options && options.newToken) updateRecord_('registrations', registration.RegistrationID, patch);
  return {
    registrationID: registration.RegistrationID,
    referenceNo: registration.ReferenceNo,
    token: token,
    status: registration.Status,
    waitingList: String(registration.Status || '').toUpperCase() === 'WAITLIST',
    event: event,
    language: lang,
    settings: settings,
    fullName: registration.FullName,
    email: registration.Email,
    replayed: true
  };
}

function tokenExpiry_() {
  var expiry = new Date(Date.now() + REGISTRATION_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  return Utilities.formatDate(expiry, CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss");
}

function makeReference_(event) {
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var code = '';
  for (var i = 0; i < 5; i += 1) code += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  var stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyMMdd');
  return 'GGN-' + stamp + '-' + code;
}

function rateLimitRegistration_(emailValue) {
  var email = normaliseEmail_(emailValue);
  if (!email) return;
  var key = 'REG_RATE:' + sha256_(email).slice(0, 32);
  var cache = CacheService.getScriptCache();
  var current = Number(cache.get(key) || 0) + 1;
  if (current > 8) {
    throw new AppError_('Too many registration attempts for this email address. Please try again later.', 'RATE_LIMITED');
  }
  cache.put(key, String(current), 3600);
}

/* ---------------------------------------------------------------- answers */

function validateAnswers_(context, event, fields, answers, lang) {
  var out = {
    fullName: '',
    email: '',
    emailRaw: '',
    phone: '',
    category: '',
    faculty: '',
    matricStaffNo: '',
    remarks: '',
    extras: {}
  };

  var master = context.masterData || [];
  var categories = masterCodes_(master, 'PARTICIPANT_CATEGORY');
  var faculties = masterCodes_(master, 'FACULTY');

  fields.forEach(function (field) {
    var key = String(field.FieldKey);
    var raw = answers[key];
    var required = isTrue_(field.Required);
    var isCore = CONFIG.CORE_FIELDS.indexOf(key) !== -1;
    var label = lang === 'my' ? (field.LabelMY || field.LabelEN) : field.LabelEN;

    var value = normaliseAnswer_(field, raw, label, required);
    if (isCore) {
      if (key === 'fullName') out.fullName = String(value || '').trim();
      else if (key === 'email') { out.email = normaliseEmail_(value); out.emailRaw = String(value || '').trim().toLowerCase(); }
      else if (key === 'phone') out.phone = String(value || '').trim();
      else if (key === 'category') out.category = String(value || '').trim().toUpperCase();
      else if (key === 'faculty') out.faculty = String(value || '').trim().toUpperCase();
      else if (key === 'matricStaffNo') out.matricStaffNo = String(value || '').trim();
      else if (key === 'remarks') out.remarks = String(value || '').trim();
    } else if (value !== '' && value !== null && value !== undefined) {
      out.extras[key] = value;
    }
  });

  if (!out.fullName) throw new AppError_('Full name is required.', 'VALIDATION', { field: 'fullName' });
  if (!out.email) throw new AppError_('Email address is required.', 'VALIDATION', { field: 'email' });
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(out.email)) {
    throw new AppError_('Enter a valid email address.', 'VALIDATION', { field: 'email' });
  }
  if (out.category && categories.indexOf(out.category) === -1) {
    throw new AppError_('Choose a participant category from the list.', 'VALIDATION', { field: 'category' });
  }
  if (out.faculty && faculties.indexOf(out.faculty) === -1) {
    throw new AppError_('Choose a faculty or organisation from the list.', 'VALIDATION', { field: 'faculty' });
  }
  if (out.phone) {
    var digits = out.phone.replace(/[^0-9]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      throw new AppError_('Enter a valid telephone number.', 'VALIDATION', { field: 'phone' });
    }
  }
  if (event.Eligibility && String(event.Eligibility).trim()) {
    // Eligibility is descriptive; no hard gate unless the organiser added one
    // as a required custom question.
  }
  return out;
}

function normaliseAnswer_(field, raw, label, required) {
  var type = String(field.FieldType || 'TEXT').toUpperCase();
  var options = parseJsonSafe_(field.OptionsJSON, []).map(function (option) {
    return String(option);
  });

  if (type === 'CHECKBOX') {
    var list = Array.isArray(raw) ? raw : (raw === undefined || raw === null || raw === '' ? [] : [raw]);
    list = list.map(function (item) { return String(item); }).filter(function (item) { return !!item; });
    var unknown = list.filter(function (item) { return options.length && options.indexOf(item) === -1; });
    if (unknown.length) throw new AppError_(label + ' has an invalid selection.', 'VALIDATION', { field: field.FieldKey });
    if (required && !list.length) throw new AppError_(label + ' is required.', 'VALIDATION', { field: field.FieldKey });
    return list.join('; ');
  }

  var value = raw === null || raw === undefined ? '' : String(raw).trim();
  if (!value) {
    if (required) throw new AppError_(label + ' is required.', 'VALIDATION', { field: field.FieldKey });
    return '';
  }

  if (type === 'EMAIL') {
    var email = normaliseEmail_(value);
    if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)) {
      throw new AppError_('Enter a valid email address for ' + label + '.', 'VALIDATION', { field: field.FieldKey });
    }
    return value;
  }
  if (type === 'PHONE') {
    var digits = value.replace(/[^0-9]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      throw new AppError_('Enter a valid telephone number for ' + label + '.', 'VALIDATION', { field: field.FieldKey });
    }
    return value;
  }
  if (type === 'NUMBER') {
    if (!/^-?\d+(\.\d+)?$/.test(value)) {
      throw new AppError_(label + ' must be a number.', 'VALIDATION', { field: field.FieldKey });
    }
    return value;
  }
  if (type === 'DATE') {
    return assertIsoDate_(value, label, true);
  }
  if (type === 'SELECT' || type === 'RADIO') {
    if (options.length && options.indexOf(value) === -1) {
      throw new AppError_('Choose a valid option for ' + label + '.', 'VALIDATION', { field: field.FieldKey });
    }
    return value;
  }
  if (type === 'TEXTAREA') {
    if (value.length > 2000) throw new AppError_(label + ' is too long.', 'VALIDATION', { field: field.FieldKey });
    return value;
  }
  if (value.length > 300) throw new AppError_(label + ' is too long.', 'VALIDATION', { field: field.FieldKey });
  return value;
}

function insertResponses_(registrationID, eventID, fields, clean, now) {
  var rows = [];
  fields.forEach(function (field) {
    var key = String(field.FieldKey);
    if (CONFIG.CORE_FIELDS.indexOf(key) !== -1) return;
    if (clean.extras[key] === undefined) return;
    rows.push({
      ResponseID: newId_('RSP'),
      RegistrationID: registrationID,
      EventID: eventID,
      FieldID: field.FieldID,
      FieldKey: key,
      Value: String(clean.extras[key])
    });
  });
  if (rows.length) insertRecords_('registrationResponses', rows);
}

function replaceResponses_(registrationID, eventID, fields, clean, now) {
  readTable_('registrationResponses').filter(function (row) {
    return String(row.RegistrationID) === String(registrationID);
  }).forEach(function (row) {
    deleteRecord_('registrationResponses', row.ResponseID);
  });
  insertResponses_(registrationID, eventID, fields, clean, now);
}

/* ------------------------------------------------------------ confirmation */

function publicConfirmationPayload_(outcome, lang) {
  var event = outcome.event;
  var index = {};
  var context = loadEventContext_();
  index = translationsIndex_(context);
  var translation = pickTranslation_(index, event.EventID, lang, lang === 'en' ? 'my' : 'en');
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(event.EventID)]);
  var registered = String(outcome.status).toUpperCase() === 'CONFIRMED';
  var payload = {
    referenceNo: outcome.referenceNo,
    token: outcome.token,
    status: outcome.status,
    fullName: outcome.fullName,
    email: outcome.email,
    language: lang,
    waitingList: !!outcome.waitingList,
    event: {
      slug: event.Slug,
      title: translation.title,
      startDate: event.StartDate,
      endDate: event.EndDate,
      startTime: event.StartTime,
      endTime: event.EndTime,
      timeZone: event.TimeZone || CONFIG.TIMEZONE,
      mode: event.Mode,
      venueName: translation.venueName,
      venueAddress: translation.venueAddress,
      organizer: event.Organizer,
      contactEmail: event.ContactEmail,
      contactPhone: event.ContactPhone
    },
    calendarEnabled: settings.CalendarEnabled,
    allowEmailCopy: settings.AllowEmailCopy,
    meetingUrl: '',
    icsToken: outcome.token
  };
  if (registered && String(event.MeetingUrlVisibility || '').toUpperCase() === 'REGISTERED') {
    payload.meetingUrl = event.OnlineMeetingUrl || '';
  }
  return payload;
}

function confirmationByToken_(token) {
  var record = registrationByToken_(token);
  var context = loadEventContext_();
  var event = mapById_(context.events, 'EventID')[String(record.EventID)];
  if (!event) throw new AppError_('Registration not found.', 'NOT_FOUND');

  var lang = assertLanguage_(record.PreferredLanguage || 'en');
  var translation = pickTranslation_(translationsIndex_(context), event.EventID, lang, lang === 'en' ? 'my' : 'en');
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(event.EventID)]);
  var responses = readTable_('registrationResponses').filter(function (row) {
    return String(row.RegistrationID) === String(record.RegistrationID);
  });

  var status = String(record.Status || '').toUpperCase();
  var payload = {
    referenceNo: record.ReferenceNo,
    status: status,
    fullName: record.FullName,
    email: record.Email,
    category: record.Category,
    faculty: record.Faculty,
    phone: record.Phone,
    submittedAt: record.SubmittedAt,
    language: lang,
    waitingList: status === 'WAITLIST',
    event: {
      slug: event.Slug,
      title: translation.title,
      startDate: event.StartDate,
      endDate: event.EndDate,
      startTime: event.StartTime,
      endTime: event.EndTime,
      timeZone: event.TimeZone || CONFIG.TIMEZONE,
      mode: event.Mode,
      venueName: translation.venueName,
      venueAddress: translation.venueAddress,
      organizer: event.Organizer,
      contactEmail: event.ContactEmail,
      contactPhone: event.ContactPhone
    },
    calendarEnabled: settings.CalendarEnabled,
    allowEmailCopy: settings.AllowEmailCopy,
    meetingUrl: status === 'CONFIRMED' && String(event.MeetingUrlVisibility || '').toUpperCase() === 'REGISTERED'
      ? (event.OnlineMeetingUrl || '')
      : '',
    responses: responses.map(function (row) { return { fieldKey: row.FieldKey, value: row.Value }; }),
    token: token,
    icsToken: token,
    eventSettings: settings
  };
  return payload;
}

function registrationByToken_(token) {
  var value = String(token || '');
  if (!/^[a-f0-9]{40,80}$/.test(value)) {
    throw new AppError_('This confirmation link is not valid.', 'INVALID_TOKEN');
  }
  var hash = sha256_(value);
  var rows = readTable_('registrations').filter(function (row) {
    return String(row.ConfirmationTokenHash || '') === hash;
  });
  var record = rows[0];
  if (!record) throw new AppError_('This confirmation link is not valid or has expired.', 'INVALID_TOKEN');
  if (record.TokenExpiresAt && String(record.TokenExpiresAt) < nowIso_()) {
    throw new AppError_('This confirmation link has expired. Ask the organiser to resend it.', 'EXPIRED_TOKEN');
  }
  return record;
}

function requestEmailCopy_(token) {
  var record = registrationByToken_(token);
  var context = loadEventContext_();
  var event = mapById_(context.events, 'EventID')[String(record.EventID)];
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(record.EventID)]);
  if (!settings.AllowEmailCopy) {
    throw new AppError_('Email copies are not enabled for this event.', 'DISABLED');
  }

  var rateKey = 'EMAIL_COPY:' + record.RegistrationID;
  var cache = CacheService.getScriptCache();
  var sentCount = Number(cache.get(rateKey) || 0);
  if (sentCount >= 3) {
    throw new AppError_('This confirmation has already been emailed a few times. Check your inbox or contact the organiser.', 'RATE_LIMITED');
  }
  cache.put(rateKey, String(sentCount + 1), 3600);

  var stored = Email.sendRegistrationConfirmation({
    registrationID: record.RegistrationID,
    referenceNo: record.ReferenceNo,
    status: record.Status,
    event: event,
    language: assertLanguage_(record.PreferredLanguage || 'en'),
    settings: settings,
    fullName: record.FullName,
    email: record.Email,
    token: token,
    force: true
  });
  if (!stored || stored.status !== 'SENT') {
    throw new AppError_('The email could not be sent right now. Please try again later.', 'MAIL_FAILED');
  }
  return { sent: true, to: maskEmail_(record.Email) };
}

/* --------------------------------------------------------------- admin side */

function listParticipants_(session, options) {
  var opts = options || {};
  var context = loadEventContext_();
  var eventID = String(opts.eventID || '');
  if (!Perm.canEventCapability(session, context, eventID, 'registration.view') &&
      !Perm.canEventCapability(session, context, eventID, 'report.view')) {
    throw new AppError_('Your role cannot view participants for this event.', 'FORBIDDEN');
  }

  var fields = (context.fields || []).filter(function (field) { return String(field.EventID) === eventID; });
  var fieldsByID = mapById_(fields, 'FieldID');
  var responses = groupBy_((context.registrations || []).length ? readTable_('registrationResponses') : [], 'RegistrationID');
  var attendance = groupBy_(readTable_('attendance'), 'RegistrationID');

  var rows = (context.registrations || []).filter(function (registration) {
    if (String(registration.EventID) !== eventID) return false;
    if (opts.status && String(registration.Status).toUpperCase() !== String(opts.status).toUpperCase()) return false;
    if (opts.category && String(registration.Category).toUpperCase() !== String(opts.category).toUpperCase()) return false;
    if (opts.faculty && String(registration.Faculty).toUpperCase() !== String(opts.faculty).toUpperCase()) return false;
    if (opts.from && String(registration.SubmittedAt || '') < opts.from) return false;
    if (opts.to && String(registration.SubmittedAt || '') > opts.to + 'T23:59:59') return false;
    if (opts.attendance) {
      var mark = (attendance[String(registration.RegistrationID)] || [])[0];
      var state = mark ? String(mark.Status).toUpperCase() : 'NOT_RECORDED';
      if (state !== String(opts.attendance).toUpperCase()) return false;
    }
    if (opts.search) {
      var needle = String(opts.search).toLowerCase();
      var haystack = [registration.FullName, registration.Email, registration.ReferenceNo, registration.Phone, registration.MatricStaffNo, registration.Faculty]
        .join(' ').toLowerCase();
      if (haystack.indexOf(needle) === -1) return false;
    }
    return true;
  });

  rows.sort(function (a, b) {
    var dir = String(opts.sort || 'newest');
    var left = String(a.SubmittedAt || '');
    var right = String(b.SubmittedAt || '');
    if (dir === 'oldest') return left < right ? -1 : 1;
    if (dir === 'name') return String(a.FullName).localeCompare(String(b.FullName));
    return left > right ? -1 : 1;
  });

  var pageSize = Math.min(Math.max(toInt_(opts.pageSize, 25), 1), 200);
  var page = Math.max(toInt_(opts.page, 1), 1);
  var total = rows.length;
  var slice = rows.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

  var items = slice.map(function (registration) {
    var mark = (attendance[String(registration.RegistrationID)] || [])[0];
    var extra = (responses[String(registration.RegistrationID)] || []).map(function (response) {
      var field = fieldsByID[String(response.FieldID)];
      return {
        fieldKey: response.FieldKey,
        label: field ? field.LabelEN : response.FieldKey,
        value: response.Value
      };
    });
    return {
      registrationID: registration.RegistrationID,
      referenceNo: registration.ReferenceNo,
      fullName: registration.FullName,
      email: registration.Email,
      phone: registration.Phone,
      category: registration.Category,
      faculty: registration.Faculty,
      matricStaffNo: registration.MatricStaffNo,
      remarks: registration.Remarks,
      status: registration.Status,
      language: registration.PreferredLanguage,
      emailStatus: registration.EmailStatus,
      submittedAt: registration.SubmittedAt,
      attendance: mark ? String(mark.Status).toUpperCase() : 'NOT_RECORDED',
      checkInAt: mark ? mark.CheckInAt : '',
      extras: extra
    };
  });

  var summary = { confirmed: 0, waitlist: 0, cancelled: 0, present: 0, absent: 0, notRecorded: 0 };
  (context.registrations || []).forEach(function (registration) {
    if (String(registration.EventID) !== eventID) return;
    var status = String(registration.Status || '').toUpperCase();
    if (status === 'CONFIRMED') summary.confirmed += 1;
    else if (status === 'WAITLIST') summary.waitlist += 1;
    else if (status === 'CANCELLED') summary.cancelled += 1;
  });
  items.forEach(function (item) {
    if (item.attendance === 'PRESENT') summary.present += 1;
    else if (item.attendance === 'ABSENT') summary.absent += 1;
    else summary.notRecorded += 1;
  });

  return {
    items: items,
    total: total,
    page: page,
    pageSize: pageSize,
    pages: Math.max(Math.ceil(total / pageSize), 1),
    summary: summary,
    fields: fields.sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); }).map(function (field) {
      return { fieldKey: field.FieldKey, label: field.LabelEN, labelMY: field.LabelMY, type: field.FieldType };
    })
  };
}

function updateRegistration_(session, input) {
  var registrationID = String((input && input.registrationID) || '');
  var context = loadEventContext_();
  var record = mapById_(context.registrations, 'RegistrationID')[registrationID];
  if (!record) throw new AppError_('Registration not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, record.EventID, 'registration.edit')) {
    throw new AppError_('Your role cannot edit this registration.', 'FORBIDDEN');
  }
  var before = { FullName: record.FullName, Email: record.Email, Phone: record.Phone, Category: record.Category, Faculty: record.Faculty, MatricStaffNo: record.MatricStaffNo, Remarks: record.Remarks };
  var patch = {
    FullName: assertText_(input.fullName !== undefined ? input.fullName : record.FullName, 'Full name', 160, true),
    Email: assertEmail_(input.email !== undefined ? input.email : record.Email, 'Email address'),
    Phone: assertPhone_(input.phone !== undefined ? input.phone : record.Phone, 'Telephone number', false),
    Category: assertText_(input.category !== undefined ? input.category : record.Category, 'Category', 60, false).toUpperCase(),
    Faculty: assertText_(input.faculty !== undefined ? input.faculty : record.Faculty, 'Faculty', 60, false).toUpperCase(),
    MatricStaffNo: assertText_(input.matricStaffNo !== undefined ? input.matricStaffNo : record.MatricStaffNo, 'Matric or staff number', 60, false),
    Remarks: assertMultiline_(input.remarks !== undefined ? input.remarks : record.Remarks, 'Remarks', 2000, false),
    UpdatedAt: nowIso_()
  };
  patch.EmailNormalized = normaliseEmail_(patch.Email);

  var clash = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === String(record.EventID) &&
      String(row.RegistrationID) !== registrationID &&
      String(row.EmailNormalized) === patch.EmailNormalized &&
      String(row.Status).toUpperCase() !== 'CANCELLED';
  })[0];
  if (clash) throw new AppError_('Another participant already uses that email address for this event.', 'DUPLICATE');

  updateRecord_('registrations', registrationID, patch);
  audit_(session, 'REGISTRATION_UPDATE', 'REGISTRATION', registrationID, before, patch);
  return { updated: true };
}

function cancelRegistration_(session, input) {
  var registrationID = String((input && input.registrationID) || '');
  var context = loadEventContext_();
  var record = mapById_(context.registrations, 'RegistrationID')[registrationID];
  if (!record) throw new AppError_('Registration not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, record.EventID, 'registration.cancel')) {
    throw new AppError_('Your role cannot cancel registrations.', 'FORBIDDEN');
  }
  if (String(record.Status).toUpperCase() === 'CANCELLED') return { alreadyCancelled: true };

  updateRecord_('registrations', registrationID, {
    Status: 'CANCELLED',
    UpdatedAt: nowIso_(),
    ConfirmationTokenHash: '',
    TokenExpiresAt: ''
  });
  audit_(session, 'REGISTRATION_CANCEL', 'REGISTRATION', registrationID, { status: record.Status }, { status: 'CANCELLED' });
  bumpRevision_(session.userID);
  return { cancelled: true };
}

function restoreRegistration_(session, input) {
  var registrationID = String((input && input.registrationID) || '');
  var context = loadEventContext_();
  var record = mapById_(context.registrations, 'RegistrationID')[registrationID];
  if (!record) throw new AppError_('Registration not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, record.EventID, 'registration.cancel')) {
    throw new AppError_('Your role cannot restore registrations.', 'FORBIDDEN');
  }
  if (String(record.Status).toUpperCase() !== 'CANCELLED') return { alreadyActive: true };

  var event = mapById_(context.events, 'EventID')[String(record.EventID)];
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(record.EventID)]);
  var confirmed = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === String(record.EventID) && String(row.Status).toUpperCase() === 'CONFIRMED';
  }).length;
  var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;
  var status = 'CONFIRMED';
  if (capacity !== null && confirmed >= capacity) {
    if (!settings.WaitingListEnabled) {
      throw new AppError_('The event is full. Enable the waiting list or raise the capacity first.', 'FULL');
    }
    status = 'WAITLIST';
  }

  var token = newToken_();
  updateRecord_('registrations', registrationID, {
    Status: status,
    ConfirmationTokenHash: sha256_(token),
    TokenExpiresAt: tokenExpiry_(),
    UpdatedAt: nowIso_()
  });
  audit_(session, 'REGISTRATION_RESTORE', 'REGISTRATION', registrationID, { status: 'CANCELLED' }, { status: status });
  bumpRevision_(session.userID);
  return { restored: true, status: status };
}

function addManualRegistration_(session, input) {
  var context = loadEventContext_();
  var eventID = String((input && input.eventID) || '');
  if (!Perm.canEventCapability(session, context, eventID, 'registration.create')) {
    throw new AppError_('Your role cannot add participants.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var email = assertEmail_(input && input.email, 'Email address');
  var duplicate = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === eventID && String(row.EmailNormalized) === email &&
      String(row.Status).toUpperCase() !== 'CANCELLED';
  })[0];
  if (duplicate) throw new AppError_('That email address is already registered for this event.', 'DUPLICATE');

  var settings = serialiseEventSettings_(settingsIndex_(context)[eventID]);
  var status = String((input && input.status) || 'CONFIRMED').toUpperCase();
  if (['CONFIRMED', 'WAITLIST'].indexOf(status) === -1) throw new AppError_('Invalid registration status.', 'VALIDATION');

  if (status === 'CONFIRMED') {
    var confirmed = (context.registrations || []).filter(function (row) {
      return String(row.EventID) === eventID && String(row.Status).toUpperCase() === 'CONFIRMED';
    }).length;
    var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;
    if (capacity !== null && confirmed >= capacity) {
      throw new AppError_('The event is full. Add the participant to the waiting list instead.', 'FULL');
    }
  }

  var token = newToken_();
  var record = {
    RegistrationID: newId_('REG'),
    EventID: eventID,
    ReferenceNo: makeReference_(event),
    FullName: assertText_(input.fullName, 'Full name', 160, true),
    Email: email,
    EmailNormalized: email,
    Phone: assertPhone_(input.phone, 'Telephone number', false),
    Category: assertText_(input.category, 'Category', 60, false).toUpperCase(),
    Faculty: assertText_(input.faculty, 'Faculty', 60, false).toUpperCase(),
    MatricStaffNo: assertText_(input.matricStaffNo, 'Matric or staff number', 60, false),
    Remarks: assertMultiline_(input.remarks, 'Remarks', 2000, false),
    PreferredLanguage: assertLanguage_(input.language || 'en'),
    Status: status,
    IdempotencyKey: 'admin-' + Utilities.getUuid(),
    ConfirmationTokenHash: sha256_(token),
    TokenExpiresAt: tokenExpiry_(),
    ConsentPublicName: false,
    EmailStatus: 'PENDING',
    Source: 'ADMIN',
    SubmittedAt: nowIso_(),
    UpdatedAt: nowIso_(),
    CreatedBy: session.userID
  };
  insertRecord_('registrations', record);
  audit_(session, 'REGISTRATION_MANUAL', 'REGISTRATION', record.RegistrationID, null, null);
  bumpRevision_(session.userID);

  var outcome = {
    registrationID: record.RegistrationID,
    referenceNo: record.ReferenceNo,
    status: record.Status,
    event: event,
    language: record.PreferredLanguage,
    settings: settings,
    fullName: record.FullName,
    email: record.Email,
    token: token
  };
  if (isTrue_(input.sendEmail) && settings.ConfirmEmailEnabled) {
    try { Email.sendRegistrationConfirmation(outcome); } catch (err) { console.warn('Manual confirmation mail failed: ' + err.message); }
  }
  return { registrationID: record.RegistrationID, referenceNo: record.ReferenceNo, status: status };
}

/* -------------------------------------------------------------- attendance */

function recordAttendance_(session, input) {
  var registrationID = String((input && input.registrationID) || '');
  var status = assertEnum_((input && input.status) || 'PRESENT', CONFIG.ATTENDANCE_STATUSES, 'Attendance status');
  var context = loadEventContext_();
  var registration = mapById_(context.registrations, 'RegistrationID')[registrationID];
  if (!registration) throw new AppError_('Registration not found.', 'NOT_FOUND');
  if (!Perm.canEventCapability(session, context, registration.EventID, 'attendance.record')) {
    throw new AppError_('Your role cannot record attendance.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[String(registration.EventID)];
  var settings = serialiseEventSettings_(settingsIndex_(context)[String(registration.EventID)]);
  if (!settings.AttendanceEnabled) {
    throw new AppError_('Attendance recording is turned off for this event.', 'DISABLED');
  }
  if (String(registration.Status).toUpperCase() !== 'CONFIRMED') {
    throw new AppError_('Only confirmed participants can be marked present.', 'INVALID_STATE');
  }

  var existing = readTable_('attendance').filter(function (row) {
    return String(row.RegistrationID) === registrationID;
  })[0];

  var record = {
    RegistrationID: registrationID,
    EventID: registration.EventID,
    Status: status,
    CheckInAt: status === 'PRESENT' ? nowIso_() : '',
    RecordedBy: session.userID,
    RecordedAt: nowIso_(),
    Note: assertText_(input.note, 'Note', 400, false)
  };

  if (existing) updateRecord_('attendance', existing.AttendanceID, record);
  else {
    record.AttendanceID = newId_('ATT');
    insertRecord_('attendance', record);
  }
  audit_(session, 'ATTENDANCE_RECORD', 'ATTENDANCE', registrationID, null, { status: status });
  return { registrationID: registrationID, status: status };
}

function attendanceSheet_(session, options) {
  var opts = options || {};
  var eventID = String(opts.eventID || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'attendance.view')) {
    throw new AppError_('Your role cannot view attendance for this event.', 'FORBIDDEN');
  }
  var marks = groupBy_(readTable_('attendance'), 'RegistrationID');
  var participants = (context.registrations || []).filter(function (registration) {
    return String(registration.EventID) === eventID && String(registration.Status).toUpperCase() === 'CONFIRMED';
  }).map(function (registration) {
    var mark = (marks[String(registration.RegistrationID)] || [])[0];
    return {
      registrationID: registration.RegistrationID,
      referenceNo: registration.ReferenceNo,
      fullName: registration.FullName,
      email: registration.Email,
      category: registration.Category,
      faculty: registration.Faculty,
      attendance: mark ? String(mark.Status).toUpperCase() : 'NOT_RECORDED',
      checkInAt: mark ? mark.CheckInAt : '',
      recordedBy: mark ? mark.RecordedBy : ''
    };
  }).sort(function (a, b) { return String(a.fullName).localeCompare(String(b.fullName)); });

  var summary = { present: 0, absent: 0, notRecorded: 0, total: participants.length };
  participants.forEach(function (participant) {
    if (participant.attendance === 'PRESENT') summary.present += 1;
    else if (participant.attendance === 'ABSENT') summary.absent += 1;
    else summary.notRecorded += 1;
  });

  return { participants: participants, summary: summary };
}
