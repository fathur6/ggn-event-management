/**
 * EventService.gs — event records, lifecycle, public projection and forms.
 *
 * Lifecycle (stored)         : DRAFT, PUBLISHED, CANCELLED, ARCHIVED
 * Lifecycle (derived on read): PUBLISHED becomes ONGOING during the event and
 *                              COMPLETED once it has ended. Nothing is rewritten
 *                              in the sheet just because time passed.
 * Registration (derived)     : NOT_OPEN, OPEN, FULL, CLOSED, WAITLIST.
 *
 * Draft events are never exposed by a public lookup, even when the slug is known.
 */

var EVENT_READY_FIELDS = ['startDate', 'endDate', 'startTime', 'endTime', 'contactEmail', 'capacity'];

function loadEventContext_() {
  return {
    events: readTable_('events'),
    translations: readTable_('eventTranslations'),
    settings: readTable_('eventSettings'),
    resources: readTable_('eventResources'),
    fields: readTable_('registrationFields'),
    registrations: readTable_('registrations'),
    assignments: readTable_('eventAssignments'),
    masterData: readTable_('masterData')
  };
}

function translationsIndex_(context) {
  var index = {};
  (context.translations || []).forEach(function (row) {
    var key = String(row.EventID);
    if (!index[key]) index[key] = {};
    index[key][String(row.Language || 'en').toLowerCase()] = row;
  });
  return index;
}

function settingsIndex_(context) {
  return mapById_(context.settings || [], 'EventID');
}

function pickTranslation_(index, eventID, lang, fallbackLang) {
  var entry = (index && index[String(eventID)]) || {};
  var primary = entry[lang] || null;
  var fallback = entry[fallbackLang] || null;
  var any = primary || fallback || entry.en || entry.my || null;
  if (!any) return { title: '', summary: '', description: '', objectives: '', registrationInstructions: '', venueName: '', venueAddress: '', mapsUrl: '', itinerary: '', targetGroups: '' };
  var source = any;
  return {
    title: source.Title || (fallback && fallback.Title) || '',
    summary: source.Summary || (fallback && fallback.Summary) || '',
    description: source.Description || (fallback && fallback.Description) || '',
    objectives: source.Objectives || (fallback && fallback.Objectives) || '',
    registrationInstructions: source.RegistrationInstructions || (fallback && fallback.RegistrationInstructions) || '',
    venueName: source.VenueName || (fallback && fallback.VenueName) || '',
    venueAddress: source.VenueAddress || (fallback && fallback.VenueAddress) || '',
    mapsUrl: source.MapsUrl || (fallback && fallback.MapsUrl) || '',
    itinerary: source.Itinerary || (fallback && fallback.Itinerary) || '',
    targetGroups: source.TargetGroups || (fallback && fallback.TargetGroups) || ''
  };
}

function defaultEventSettings_() {
  return {
    DefaultLanguage: systemDefaultLanguage_(),
    ShowPoster: true,
    ShowParticipantNames: isTrue_(getSetting_('DefaultShowParticipantNames', 'false')),
    ShowRegistrationCount: true,
    ShowRemainingSeats: isTrue_(getSetting_('DefaultShowRemainingSeats', 'true')),
    ShowClosingDate: true,
    ShowMaterials: true,
    ConfirmEmailEnabled: isTrue_(getSetting_('DefaultConfirmationEmail', 'true')),
    AllowEmailCopy: true,
    CalendarEnabled: isTrue_(getSetting_('DefaultCalendarEnabled', 'true')),
    WaitingListEnabled: isTrue_(getSetting_('DefaultWaitingList', 'true')),
    AttendanceEnabled: isTrue_(getSetting_('DefaultAttendanceEnabled', 'false')),
    ConsentPublicNames: false
  };
}

function eventCounts_(registrations, eventIDs) {
  var counts = {};
  var wanted = eventIDs ? mapById_(eventIDs.map(function (id) { return { EventID: id }; }), 'EventID') : null;
  (registrations || []).forEach(function (registration) {
    var eventID = String(registration.EventID);
    if (wanted && !wanted[eventID]) return;
    if (!counts[eventID]) counts[eventID] = { confirmed: 0, waitlist: 0, cancelled: 0, total: 0 };
    var status = String(registration.Status || '').toUpperCase();
    counts[eventID].total += 1;
    if (status === 'CONFIRMED') counts[eventID].confirmed += 1;
    else if (status === 'WAITLIST') counts[eventID].waitlist += 1;
    else if (status === 'CANCELLED') counts[eventID].cancelled += 1;
  });
  return counts;
}

/* --------------------------------------------------------------- lifecycle */

function effectiveLifecycleStatus_(event, reference) {
  var stored = String(event.LifecycleStatus || 'DRAFT').toUpperCase();
  if (stored !== 'PUBLISHED') return stored;
  var now = reference || new Date();
  var start = zonedInstant_(event.StartDate, event.StartTime || '00:00');
  var end = zonedInstant_(event.EndDate, event.EndTime || '23:59');
  if (start && now.getTime() < start.getTime()) return 'PUBLISHED';
  if (end && now.getTime() > end.getTime()) return 'COMPLETED';
  if (start && end && now.getTime() >= start.getTime() && now.getTime() <= end.getTime()) return 'ONGOING';
  return 'PUBLISHED';
}

function registrationState_(event, confirmedCount, reference) {
  var now = reference || new Date();
  var stored = String(event.LifecycleStatus || 'DRAFT').toUpperCase();
  if (stored !== 'PUBLISHED') {
    return { status: 'CLOSED', reason: stored === 'CANCELLED' ? 'EVENT_CANCELLED' : 'NOT_PUBLISHED' };
  }

  var override = String(event.RegistrationStatusOverride || 'AUTO').toUpperCase();
  if (override === 'CLOSED') return { status: 'CLOSED', reason: 'CLOSED_BY_ADMIN' };
  if (override === 'OPEN') {
    if (!isTrue_(event.UnlimitedCapacity) && Number(event.Capacity) > 0 && confirmedCount >= Number(event.Capacity)) {
      return { status: 'FULL', reason: 'CAPACITY_REACHED' };
    }
    return { status: 'OPEN', reason: 'OPEN_BY_ADMIN' };
  }

  var opens = event.RegistrationOpenAt ? new Date(String(event.RegistrationOpenAt).replace(' ', 'T')) : null;
  var closes = event.RegistrationClosedAt ? new Date(String(event.RegistrationClosedAt).replace(' ', 'T')) : null;
  if (opens && now.getTime() < opens.getTime()) return { status: 'NOT_OPEN', reason: 'OPENS_LATER' };
  if (closes && now.getTime() > closes.getTime()) return { status: 'CLOSED', reason: 'DEADLINE_PASSED' };
  // A programme that has already finished cannot accept new registrations,
  // even when no explicit deadline was configured.
  var eventEnd = zonedInstant_(event.EndDate || event.StartDate, event.EndTime || '23:59');
  if (eventEnd && now.getTime() > eventEnd.getTime()) return { status: 'CLOSED', reason: 'EVENT_ENDED' };
  if (!isTrue_(event.UnlimitedCapacity) && Number(event.Capacity) > 0 && confirmedCount >= Number(event.Capacity)) {
    return { status: 'FULL', reason: 'CAPACITY_REACHED' };
  }
  return { status: 'OPEN', reason: 'WITHIN_WINDOW' };
}

/* ------------------------------------------------------------ admin read */

function listEvents_(session, options) {
  var opts = options || {};
  var context = loadEventContext_();
  var allowed = Perm.visibleEventIDs(session, context);
  var translations = translationsIndex_(context);
  var settingsMap = settingsIndex_(context);
  var counts = eventCounts_(context.registrations);
  var lang = assertLanguage_(opts.lang || 'en');

  var rows = context.events.filter(function (event) {
    if (!allowed[event.EventID]) return false;
    if (!opts.includeArchived && String(event.LifecycleStatus).toUpperCase() === 'ARCHIVED' && !opts.status) return false;
    if (opts.status && String(event.LifecycleStatus).toUpperCase() !== String(opts.status).toUpperCase()) return false;
    if (opts.type && String(event.EventType).toUpperCase() !== String(opts.type).toUpperCase()) return false;
    if (opts.from && String(event.StartDate || '') < opts.from) return false;
    if (opts.to && String(event.StartDate || '') > opts.to) return false;
    if (opts.search) {
      var haystack = [
        event.Slug, event.Organizer, event.CoOrganizer, event.CoordinatorName,
        pickTranslation_(translations, event.EventID, 'en', 'my').title,
        pickTranslation_(translations, event.EventID, 'my', 'en').title
      ].join(' ').toLowerCase();
      if (haystack.indexOf(String(opts.search).toLowerCase()) === -1) return false;
    }
    return true;
  });

  rows.sort(function (a, b) {
    return String(a.StartDate || '') < String(b.StartDate || '') ? 1 : -1;
  });

  var total = rows.length;
  var pageSize = Math.min(Math.max(toInt_(opts.pageSize, 25), 1), 200);
  var page = Math.max(toInt_(opts.page, 1), 1);
  var start = (page - 1) * pageSize;
  var pageRows = rows.slice(start, start + pageSize);

  return {
    items: pageRows.map(function (event) {
      return eventSummary_(event, translations, settingsMap[event.EventID], counts[String(event.EventID)], lang);
    }),
    total: total,
    page: page,
    pageSize: pageSize,
    pages: Math.max(Math.ceil(total / pageSize), 1)
  };
}

function eventSummary_(event, translations, eventSettings, count, lang) {
  var effective = effectiveLifecycleStatus_(event);
  var registration = registrationState_(event, (count && count.confirmed) || 0);
  var translation = pickTranslation_(translations, event.EventID, lang, lang === 'en' ? 'my' : 'en');
  var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;
  return {
    eventID: event.EventID,
    slug: event.Slug,
    type: event.EventType,
    title: translation.title,
    summary: translation.summary,
    organizer: event.Organizer,
    startDate: event.StartDate,
    endDate: event.EndDate,
    startTime: event.StartTime,
    endTime: event.EndTime,
    mode: event.Mode,
    lifecycleStatus: effective,
    storedStatus: String(event.LifecycleStatus || '').toUpperCase(),
    registrationStatus: registration.status,
    registrationReason: registration.reason,
    capacity: capacity,
    unlimitedCapacity: isTrue_(event.UnlimitedCapacity),
    confirmed: (count && count.confirmed) || 0,
    waitlist: (count && count.waitlist) || 0,
    cancelled: (count && count.cancelled) || 0,
    remainingSeats: capacity === null ? null : Math.max(capacity - ((count && count.confirmed) || 0), 0),
    utilization: capacity ? Math.min(Math.round((((count && count.confirmed) || 0) / capacity) * 100), 100) : null,
    registrationOpenAt: event.RegistrationOpenAt,
    registrationClosedAt: event.RegistrationClosedAt,
    defaultLanguage: eventSettings ? String(eventSettings.DefaultLanguage || 'en') : systemDefaultLanguage_(),
    updatedAt: event.UpdatedAt
  };
}

function getEvent_(session, eventID) {
  var context = loadEventContext_();
  if (!Perm.canViewEvent(session, context, eventID)) {
    throw new AppError_('This event is not available to your account.', 'NOT_FOUND');
  }
  var event = mapById_(context.events, 'EventID')[String(eventID)];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var translations = translationsIndex_(context);
  var billing = eventCounts_(context.registrations, [event.EventID])[String(event.EventID)] || { confirmed: 0, waitlist: 0, cancelled: 0 };
  var eventSettings = settingsIndex_(context)[String(event.EventID)] || null;
  var resources = (context.resources || []).filter(function (resource) {
    return String(resource.EventID) === String(event.EventID);
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });
  var fields = (context.fields || []).filter(function (field) {
    return String(field.EventID) === String(event.EventID);
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });
  var assignments = (context.assignments || []).filter(function (assignment) {
    return String(assignment.EventID) === String(event.EventID);
  });

  var registration = registrationState_(event, billing.confirmed);

  return {
    event: serialiseEvent_(event),
    translations: {
      en: serialiseTranslation_(translations[String(event.EventID)] && translations[String(event.EventID)].en),
      my: serialiseTranslation_(translations[String(event.EventID)] && translations[String(event.EventID)].my)
    },
    settings: serialiseEventSettings_(eventSettings),
    resources: resources.map(serialiseResource_),
    fields: fields.map(serialiseField_),
    assignments: assignments,
    counts: billing,
    registration: registration,
    effectiveStatus: effectiveLifecycleStatus_(event),
    readiness: publicationReadiness_(event, translations[String(event.EventID)] || {}),
    permissions: {
      canEdit: Perm.canEventCapability(session, context, event.EventID, 'event.edit'),
      canPublish: Perm.canEventCapability(session, context, event.EventID, 'event.publish') || Perm.has(session, 'event.publish'),
      canArchive: Perm.has(session, 'event.archive'),
      canManageResources: Perm.canEventCapability(session, context, event.EventID, 'resource.manage'),
      canManageFields: Perm.canEventCapability(session, context, event.EventID, 'field.manage'),
      canViewParticipants: Perm.canEventCapability(session, context, event.EventID, 'registration.view'),
      canManageAssignments: Perm.has(session, 'event.assign')
    }
  };
}

function serialiseEvent_(event) {
  return {
    eventID: event.EventID,
    slug: event.Slug,
    type: event.EventType,
    organizer: event.Organizer || '',
    coOrganizer: event.CoOrganizer || '',
    coordinatorName: event.CoordinatorName || '',
    coordinatorEmail: event.CoordinatorEmail || '',
    contactEmail: event.ContactEmail || '',
    contactPhone: event.ContactPhone || '',
    startDate: event.StartDate || '',
    endDate: event.EndDate || '',
    startTime: event.StartTime || '',
    endTime: event.EndTime || '',
    timeZone: event.TimeZone || CONFIG.TIMEZONE,
    mode: event.Mode || 'PHYSICAL',
    onlineMeetingUrl: event.OnlineMeetingUrl || '',
    meetingUrlVisibility: event.MeetingUrlVisibility || 'REGISTERED',
    capacity: Number(event.Capacity) || 0,
    unlimitedCapacity: isTrue_(event.UnlimitedCapacity),
    registrationOpenAt: event.RegistrationOpenAt || '',
    registrationClosedAt: event.RegistrationClosedAt || '',
    eligibility: event.Eligibility || '',
    registrationStatusOverride: event.RegistrationStatusOverride || 'AUTO',
    lifecycleStatus: String(event.LifecycleStatus || 'DRAFT').toUpperCase(),
    publishedAt: event.PublishedAt || '',
    archivedAt: event.ArchivedAt || '',
    createdBy: event.CreatedBy || '',
    createdAt: event.CreatedAt || '',
    updatedAt: event.UpdatedAt || ''
  };
}

function serialiseTranslation_(row) {
  if (!row) {
    return {
      title: '', summary: '', description: '', objectives: '',
      registrationInstructions: '', venueName: '', venueAddress: '', mapsUrl: '',
      itinerary: '', targetGroups: ''
    };
  }
  return {
    title: row.Title || '',
    summary: row.Summary || '',
    description: row.Description || '',
    objectives: row.Objectives || '',
    registrationInstructions: row.RegistrationInstructions || '',
    venueName: row.VenueName || '',
    venueAddress: row.VenueAddress || '',
    mapsUrl: row.MapsUrl || '',
    itinerary: row.Itinerary || '',
    targetGroups: row.TargetGroups || ''
  };
}

function serialiseEventSettings_(row) {
  var defaults = defaultEventSettings_();
  if (!row) return defaults;
  var out = {};
  Object.keys(defaults).forEach(function (key) {
    out[key] = row[key] === null || row[key] === undefined ? defaults[key] : row[key];
  });
  return out;
}

function serialiseResource_(row) {
  return {
    resourceID: row.ResourceID,
    eventID: row.EventID,
    title: row.Title,
    titleMY: row.TitleMY || '',
    type: row.ResourceType,
    driveFileID: row.DriveFileID || '',
    externalUrl: row.ExternalUrl || '',
    mimeType: row.MimeType || '',
    fileSize: Number(row.FileSize) || 0,
    visibility: row.Visibility || 'ADMIN',
    displayOrder: Number(row.DisplayOrder) || 0,
    uploadedBy: row.UploadedBy || '',
    uploadedAt: row.UploadedAt || '',
    status: row.Status || 'ACTIVE'
  };
}

function serialiseField_(row) {
  return {
    fieldID: row.FieldID,
    fieldKey: row.FieldKey,
    labelEN: row.LabelEN,
    labelMY: row.LabelMY || row.LabelEN,
    type: row.FieldType,
    required: isTrue_(row.Required),
    options: parseJsonSafe_(row.OptionsJSON, []),
    helpEN: row.HelpEN || '',
    helpMY: row.HelpMY || '',
    placeholderEN: row.PlaceholderEN || '',
    placeholderMY: row.PlaceholderMY || '',
    order: Number(row.DisplayOrder) || 0,
    active: row.Active === null || row.Active === undefined ? true : isTrue_(row.Active)
  };
}

function publicationReadiness_(event, translationSet) {
  var missing = [];
  var en = translationSet.en || {};
  var my = translationSet.my || {};
  var defaultLang = systemDefaultLanguage_();
  var primary = defaultLang === 'my' ? my : en;
  if (!String(primary.Title || en.Title || my.Title || '').trim()) missing.push('title');
  EVENT_READY_FIELDS.forEach(function (field) {
    var map = {
      startDate: event.StartDate,
      endDate: event.EndDate,
      startTime: event.StartTime,
      endTime: event.EndTime,
      contactEmail: event.ContactEmail,
      capacity: isTrue_(event.UnlimitedCapacity) ? 'unlimited' : event.Capacity
    };
    if (!map[field]) missing.push(field);
  });
  if (!String(event.Slug || '').trim()) missing.push('slug');
  return { ready: missing.length === 0, missing: missing };
}

/* ----------------------------------------------------------- admin write */

function saveEvent_(session, payload) {
  var input = payload || {};
  var eventID = input.eventID ? String(input.eventID) : '';
  var context = loadEventContext_();
  var existing = eventID ? mapById_(context.events, 'EventID')[eventID] : null;

  if (eventID && !existing) throw new AppError_('Event not found.', 'NOT_FOUND');

  if (existing) {
    if (!Perm.canEditEvent(session, context, eventID)) {
      throw new AppError_('Your role does not permit editing this event.', 'FORBIDDEN');
    }
  } else {
    Perm.assertCapability(session, 'event.create');
  }

  var translations = input.translations || {};
  var en = translations.en || {};
  var my = translations.my || {};
  var titleEN = assertText_(en.title, 'Event title (English)', 200, false);
  var titleMY = assertText_(my.title, 'Event title (Bahasa Melayu)', 200, false);
  if (!titleEN && !titleMY) {
    throw new AppError_('Provide the event title in at least one language.', 'VALIDATION', { field: 'title' });
  }

  var startDate = assertIsoDate_(input.startDate, 'Start date', true);
  var endDate = assertIsoDate_(input.endDate || input.startDate, 'End date', true);
  if (endDate < startDate) throw new AppError_('The end date cannot be before the start date.', 'VALIDATION', { field: 'endDate' });

  var startTime = assertTime_(input.startTime, 'Start time', true);
  var endTime = assertTime_(input.endTime, 'End time', true);
  if (startDate === endDate && endTime <= startTime) {
    throw new AppError_('The end time must be after the start time for a single-day event.', 'VALIDATION', { field: 'endTime' });
  }

  var openAt = assertDateTime_(input.registrationOpenAt, 'Registration opening', false);
  var closeAt = assertDateTime_(input.registrationClosedAt, 'Registration closing', false);
  if (openAt && closeAt && closeAt <= openAt) {
    throw new AppError_('Registration must close after it opens.', 'VALIDATION', { field: 'registrationClosedAt' });
  }

  var unlimited = isTrue_(input.unlimitedCapacity);
  var capacity = unlimited ? 0 : assertInteger_(input.capacity, 'Maximum capacity', { required: true, min: 1, max: 100000 });
  var mode = assertEnum_(input.mode || 'PHYSICAL', CONFIG.EVENT_MODES, 'Event mode');
  var meetingVisibility = assertEnum_(input.meetingUrlVisibility || 'REGISTERED', CONFIG.MEETING_URL_VISIBILITY, 'Meeting link visibility');
  var onlineUrl = assertUrl_(input.onlineMeetingUrl, 'Online meeting link', mode !== 'PHYSICAL', {
    hosts: ['meet.google.com', 'zoom.us', 'us02web.zoom.us', 'teams.microsoft.com', 'webex.com', 'unisza-edu-my.zoom.us']
  });
  if (mode !== 'PHYSICAL' && !onlineUrl) {
    throw new AppError_('An online or hybrid event needs a meeting link.', 'VALIDATION', { field: 'onlineMeetingUrl' });
  }

  var eventType = assertEnum_(input.type || 'WORKSHOP', masterCodes_(context.masterData, 'EVENT_TYPE'), 'Event type');
  var contactEmail = assertEmail_(input.contactEmail, 'Contact email');
  var coordinatorEmail = input.coordinatorEmail ? assertEmail_(input.coordinatorEmail, 'Coordinator email') : '';
  var mapsUrl = assertUrl_(en.mapsUrl || my.mapsUrl, 'Google Maps link', false);
  var slug = existing ? existing.Slug : makeEventSlug_(input, context, titleEN || titleMY);

  var now = nowIso_();
  var record = {
    Slug: slug,
    EventType: eventType,
    Organizer: assertText_(input.organizer, 'Organizer', 200, true),
    CoOrganizer: assertText_(input.coOrganizer, 'Co-organizer', 200, false),
    CoordinatorName: assertText_(input.coordinatorName, 'Event coordinator', 160, false),
    CoordinatorEmail: coordinatorEmail,
    ContactEmail: contactEmail,
    ContactPhone: assertText_(input.contactPhone, 'Contact telephone', 40, false),
    StartDate: startDate,
    EndDate: endDate,
    StartTime: startTime,
    EndTime: endTime,
    TimeZone: CONFIG.TIMEZONE,
    Mode: mode,
    OnlineMeetingUrl: onlineUrl,
    MeetingUrlVisibility: meetingVisibility,
    Capacity: capacity,
    UnlimitedCapacity: unlimited,
    RegistrationOpenAt: openAt,
    RegistrationClosedAt: closeAt,
    Eligibility: assertMultiline_(input.eligibility, 'Participant eligibility', 2000, false),
    RegistrationStatusOverride: assertEnum_(input.registrationStatusOverride || 'AUTO', ['AUTO', 'OPEN', 'CLOSED'], 'Registration override'),
    UpdatedAt: now
  };

  var savedID = existing ? existing.EventID : newId_('EVT');
  if (existing) {
    record.Version = (Number(existing.Version) || 0) + 1;
    updateRecord_('events', savedID, record);
  } else {
    record.EventID = savedID;
    record.LifecycleStatus = 'DRAFT';
    record.PublishedAt = '';
    record.ArchivedAt = '';
    record.CreatedBy = session.userID;
    record.CreatedAt = now;
    record.Version = 1;
    insertRecord_('events', record);
  }

  saveTranslation_(savedID, 'en', en, now);
  saveTranslation_(savedID, 'my', my, now);
  saveEventSettings_(savedID, input.settings || {}, now);

  if (!existing) {
    createDefaultFields_(savedID, now);
  }

  audit_(session, existing ? 'EVENT_UPDATE' : 'EVENT_CREATE', 'EVENT', savedID, existing, record);
  bumpRevision_(session.userID);

  return getEvent_(session, savedID);
}

function masterCodes_(masterData, category) {
  var codes = (masterData || []).filter(function (row) {
    return String(row.Category) === category && (row.Active === null || row.Active === undefined || isTrue_(row.Active));
  }).map(function (row) { return String(row.Code).toUpperCase(); });
  return codes.length ? codes : ['OTHER'];
}

function makeEventSlug_(input, context, fallbackTitle) {
  var requested = String(input.slug || '').trim().toLowerCase();
  var base = requested || fallbackTitle;
  var taken = (context.events || []).map(function (event) { return event.Slug; });
  if (requested) {
    if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(requested)) {
      throw new AppError_('The public link may only contain lowercase letters, numbers and hyphens (3–60 characters).', 'VALIDATION', { field: 'slug' });
    }
    var isSelf = input.eventID && (context.events || []).some(function (event) {
      return String(event.EventID) === String(input.eventID) && String(event.Slug) === requested;
    });
    if (!isSelf && taken.indexOf(requested) !== -1) {
      throw new AppError_('That public link is already used by another event.', 'VALIDATION', { field: 'slug' });
    }
    return requested;
  }
  return uniqueSlug_(base, taken);
}

function saveTranslation_(eventID, language, data, now) {
  var rows = readTable_('eventTranslations');
  var existing = null;
  rows.forEach(function (row) {
    if (String(row.EventID) === String(eventID) && String(row.Language).toLowerCase() === language) existing = row;
  });

  var record = {
    EventID: eventID,
    Language: language,
    Title: assertText_(data.title, 'Event title', 200, false),
    Summary: assertText_(data.summary, 'Short description', 400, false),
    Description: assertMultiline_(data.description, 'Programme description', 12000, false),
    Objectives: assertMultiline_(data.objectives, 'Programme objectives', 6000, false),
    RegistrationInstructions: assertMultiline_(data.registrationInstructions, 'Registration instructions', 4000, false),
    VenueName: assertText_(data.venueName, 'Venue name', 200, false),
    VenueAddress: assertMultiline_(data.venueAddress, 'Venue address', 600, false),
    MapsUrl: assertUrl_(data.mapsUrl, 'Google Maps link', false),
    Itinerary: assertMultiline_(data.itinerary, 'Programme itinerary', 8000, false),
    TargetGroups: assertStringList_(data.targetGroups, 'Target groups').join(','),
    UpdatedAt: now
  };

  if (existing) {
    updateRecord_('eventTranslations', existing.TranslationID, record);
  } else {
    record.TranslationID = newId_('TRN');
    insertRecord_('eventTranslations', record);
  }
}

function saveEventSettings_(eventID, data, now) {
  var existing = getRecord_('eventSettings', eventID);
  var defaults = defaultEventSettings_();
  var record = { EventID: eventID, UpdatedAt: now };
  Object.keys(defaults).forEach(function (key) {
    if (key === 'DefaultLanguage') {
      record[key] = assertLanguage_(
        data.DefaultLanguage || data.defaultLanguage ||
        (existing && existing.DefaultLanguage) || defaults.DefaultLanguage
      );
      return;
    }
    record[key] = data[key] === undefined
      ? (existing && existing[key] !== null && existing[key] !== undefined ? existing[key] : defaults[key])
      : isTrue_(data[key]);
  });
  if (existing) updateRecord_('eventSettings', eventID, record);
  else insertRecord_('eventSettings', record);
}

function createDefaultFields_(eventID, now) {
  var defaults = [
    ['fullName', 'Full name', 'Nama penuh', 'TEXT', true, 1],
    ['email', 'Email address', 'Alamat e-mel', 'EMAIL', true, 2],
    ['phone', 'Telephone number', 'Nombor telefon', 'PHONE', true, 3],
    ['category', 'Participant category', 'Kategori peserta', 'SELECT', true, 4],
    ['faculty', 'Faculty / institute / organisation', 'Fakulti / institut / organisasi', 'SELECT', true, 5],
    ['matricStaffNo', 'Matric or staff number', 'Nombor matrik atau staf', 'TEXT', false, 6],
    ['remarks', 'Remarks', 'Catatan', 'TEXTAREA', false, 7]
  ];
  var rows = defaults.map(function (entry) {
    return {
      FieldID: newId_('FLD'),
      EventID: eventID,
      FieldKey: entry[0],
      LabelEN: entry[1],
      LabelMY: entry[2],
      FieldType: entry[3],
      Required: entry[4],
      OptionsJSON: '',
      HelpEN: '',
      HelpMY: '',
      PlaceholderEN: '',
      PlaceholderMY: '',
      DisplayOrder: entry[5],
      Active: true,
      UpdatedAt: now
    };
  });
  insertRecords_('registrationFields', rows);
}

/* -------------------------------------------------------- fields (forms) */

function saveField_(session, payload) {
  var input = payload || {};
  var eventID = String(input.eventID || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'field.manage')) {
    throw new AppError_('Your role does not permit editing this event form.', 'FORBIDDEN');
  }

  var type = assertEnum_(input.type || 'TEXT', CONFIG.FIELD_TYPES, 'Question type');
  var fieldID = input.fieldID ? String(input.fieldID) : '';
  var existing = fieldID ? mapById_(context.fields, 'FieldID')[fieldID] : null;
  if (fieldID && !existing) throw new AppError_('Question not found.', 'NOT_FOUND');

  var options = assertStringList_(input.options, 'Options', 40);
  if ((type === 'SELECT' || type === 'RADIO') && !options.length) {
    throw new AppError_('A dropdown or radio question needs at least one option.', 'VALIDATION', { field: 'options' });
  }

  var key = existing ? existing.FieldKey : String(input.fieldKey || '').trim();
  if (!key) key = 'q_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  if (!/^[a-zA-Z0-9_]{2,40}$/.test(key)) {
    throw new AppError_('The question key may only contain letters, numbers and underscores.', 'VALIDATION', { field: 'fieldKey' });
  }
  if (CONFIG.CORE_FIELDS.indexOf(key) !== -1 && !existing) {
    throw new AppError_('That question key is reserved.', 'VALIDATION', { field: 'fieldKey' });
  }
  var duplicate = (context.fields || []).some(function (field) {
    return String(field.EventID) === eventID && field.FieldKey === key && field.FieldID !== fieldID;
  });
  if (duplicate) throw new AppError_('Another question already uses that key.', 'VALIDATION', { field: 'fieldKey' });

  var order = assertInteger_(input.order, 'Display order', { min: 0, max: 999, fallback: 50 });
  var record = {
    EventID: eventID,
    FieldKey: key,
    LabelEN: assertText_(input.labelEN, 'Question label (English)', 200, true),
    LabelMY: assertText_(input.labelMY || input.labelEN, 'Question label (Bahasa Melayu)', 200, true),
    FieldType: type,
    Required: isTrue_(input.required),
    OptionsJSON: options.length ? JSON.stringify(options) : '',
    HelpEN: assertText_(input.helpEN, 'Help text (English)', 400, false),
    HelpMY: assertText_(input.helpMY, 'Help text (Bahasa Melayu)', 400, false),
    PlaceholderEN: assertText_(input.placeholderEN, 'Placeholder (English)', 160, false),
    PlaceholderMY: assertText_(input.placeholderMY, 'Placeholder (Bahasa Melayu)', 160, false),
    DisplayOrder: order,
    Active: input.active === undefined ? true : isTrue_(input.active),
    UpdatedAt: nowIso_()
  };

  if (existing) {
    updateRecord_('registrationFields', fieldID, record);
  } else {
    record.FieldID = newId_('FLD');
    insertRecord_('registrationFields', record);
  }
  audit_(session, existing ? 'FIELD_UPDATE' : 'FIELD_CREATE', 'EVENT', eventID, null, { field: key });
  bumpRevision_(session.userID);
  return { fieldID: existing ? fieldID : record.FieldID, fieldKey: key };
}

function deleteField_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var fieldID = String((input && input.fieldID) || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'field.manage')) {
    throw new AppError_('Your role does not permit editing this event form.', 'FORBIDDEN');
  }
  var field = mapById_(context.fields, 'FieldID')[fieldID];
  if (!field || String(field.EventID) !== eventID) throw new AppError_('Question not found.', 'NOT_FOUND');
  if (CONFIG.CORE_FIELDS.indexOf(String(field.FieldKey)) !== -1) {
    throw new AppError_('Core questions cannot be removed. Deactivate them instead.', 'FORBIDDEN');
  }
  var responses = readTable_('registrationResponses').filter(function (response) {
    return String(response.FieldID) === fieldID;
  });
  if (responses.length) {
    updateRecord_('registrationFields', fieldID, { Active: false, UpdatedAt: nowIso_() });
    audit_(session, 'FIELD_DEACTIVATE', 'EVENT', eventID, null, { field: field.FieldKey, responses: responses.length });
    return { deactivated: true };
  }
  deleteRecord_('registrationFields', fieldID);
  audit_(session, 'FIELD_DELETE', 'EVENT', eventID, null, { field: field.FieldKey });
  bumpRevision_(session.userID);
  return { deleted: true };
}

function reorderFields_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var order = (input && input.order) || [];
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'field.manage')) {
    throw new AppError_('Your role does not permit editing this event form.', 'FORBIDDEN');
  }
  order.forEach(function (fieldID, index) {
    var field = mapById_(context.fields, 'FieldID')[String(fieldID)];
    if (!field || String(field.EventID) !== eventID) return;
    updateRecord_('registrationFields', field.FieldID, { DisplayOrder: index + 1, UpdatedAt: nowIso_() });
  });
  bumpRevision_(session.userID);
  return { reordered: order.length };
}

/* ------------------------------------------------- lifecycle transitions */

function publishEvent_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var context = loadEventContext_();
  if (!Perm.has(session, 'event.publish')) throw new AppError_('Your role cannot publish events.', 'FORBIDDEN');
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, context.assignments, eventID)) {
    throw new AppError_('Your role cannot publish this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  if (String(event.LifecycleStatus).toUpperCase() === 'ARCHIVED') {
    throw new AppError_('Restore the event before publishing it.', 'INVALID_STATE');
  }

  var translations = translationsIndex_(context)[eventID] || {};
  var readiness = publicationReadiness_(event, translations);
  if (!readiness.ready) {
    throw new AppError_('Complete the event before publishing. Missing: ' + readiness.missing.join(', ') + '.', 'NOT_READY', readiness);
  }

  var now = nowIso_();
  updateRecord_('events', eventID, {
    LifecycleStatus: 'PUBLISHED',
    PublishedAt: event.PublishedAt || now,
    ArchivedAt: '',
    UpdatedAt: now
  });
  audit_(session, 'EVENT_PUBLISH', 'EVENT', eventID, { status: event.LifecycleStatus }, { status: 'PUBLISHED' });
  bumpRevision_(session.userID);
  return getEvent_(session, eventID);
}

function setEventStatus_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var status = assertEnum_(input && input.status, CONFIG.EVENT_STATUSES, 'Event status');
  var context = loadEventContext_();
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  if (!Perm.has(session, 'event.publish')) throw new AppError_('Your role cannot change event status.', 'FORBIDDEN');
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, context.assignments, eventID)) {
    throw new AppError_('Your role cannot change this event.', 'FORBIDDEN');
  }

  if (status === 'ARCHIVED') return archiveEvent_(session, { eventID: eventID });
  if (status === 'DRAFT' && String(event.LifecycleStatus).toUpperCase() === 'ARCHIVED') {
    throw new AppError_('Restore an archived event instead of reverting it to draft.', 'INVALID_STATE');
  }

  var now = nowIso_();
  var patch = { LifecycleStatus: status, UpdatedAt: now };
  if (status === 'PUBLISHED' && !event.PublishedAt) patch.PublishedAt = now;
  updateRecord_('events', eventID, patch);
  audit_(session, 'EVENT_STATUS', 'EVENT', eventID, { status: event.LifecycleStatus }, { status: status });
  bumpRevision_(session.userID);
  return getEvent_(session, eventID);
}

function archiveEvent_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var context = loadEventContext_();
  if (!Perm.has(session, 'event.archive')) throw new AppError_('Your role cannot archive events.', 'FORBIDDEN');
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, context.assignments, eventID)) {
    throw new AppError_('Your role cannot archive this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  updateRecord_('events', eventID, {
    LifecycleStatus: 'ARCHIVED',
    ArchivedAt: nowIso_(),
    UpdatedAt: nowIso_()
  });
  audit_(session, 'EVENT_ARCHIVE', 'EVENT', eventID, { status: event.LifecycleStatus }, { status: 'ARCHIVED' });
  bumpRevision_(session.userID);
  return { eventID: eventID, archived: true };
}

function restoreEvent_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var context = loadEventContext_();
  if (!Perm.has(session, 'event.archive')) throw new AppError_('Your role cannot restore events.', 'FORBIDDEN');
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, context.assignments, eventID)) {
    throw new AppError_('Your role cannot restore this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  var status = event.PublishedAt ? 'PUBLISHED' : 'DRAFT';
  updateRecord_('events', eventID, {
    LifecycleStatus: status,
    ArchivedAt: '',
    UpdatedAt: nowIso_()
  });
  audit_(session, 'EVENT_RESTORE', 'EVENT', eventID, { status: 'ARCHIVED' }, { status: status });
  bumpRevision_(session.userID);
  return getEvent_(session, eventID);
}

/**
 * A draft with no registrations may be deleted outright. Anything else is
 * archived so participant records can never disappear through the UI.
 */
function deleteEvent_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var context = loadEventContext_();
  Perm.assertCapability(session, 'event.create');
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, context.assignments, eventID)) {
    throw new AppError_('Your role cannot delete this event.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var registrations = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === eventID;
  });
  if (registrations.length) {
    return archiveEvent_(session, { eventID: eventID });
  }
  if (String(event.LifecycleStatus).toUpperCase() !== 'DRAFT' && String(event.LifecycleStatus).toUpperCase() !== 'ARCHIVED') {
    throw new AppError_('Published events are archived, not deleted.', 'INVALID_STATE');
  }

  (context.resources || []).filter(function (row) { return String(row.EventID) === eventID; })
    .forEach(function (row) { deleteRecord_('eventResources', row.ResourceID); });
  (context.fields || []).filter(function (row) { return String(row.EventID) === eventID; })
    .forEach(function (row) { deleteRecord_('registrationFields', row.FieldID); });
  (context.translations || []).filter(function (row) { return String(row.EventID) === eventID; })
    .forEach(function (row) { deleteRecord_('eventTranslations', row.TranslationID); });
  if (getRecord_('eventSettings', eventID)) deleteRecord_('eventSettings', eventID);
  deleteRecord_('events', eventID);

  audit_(session, 'EVENT_DELETE', 'EVENT', eventID, event, null);
  bumpRevision_(session.userID);
  return { eventID: eventID, deleted: true };
}

function duplicateEvent_(session, input) {
  var eventID = String((input && input.eventID) || '');
  Perm.assertCapability(session, 'event.create');
  var detail = getEvent_(session, eventID);
  if (!Perm.isGlobal(session) && !Perm.ownsEvent(session, loadEventContext_().assignments, eventID)) {
    throw new AppError_('Your role cannot copy this event.', 'FORBIDDEN');
  }
  var payload = {
    type: detail.event.type,
    organizer: detail.event.organizer,
    coOrganizer: detail.event.coOrganizer,
    coordinatorName: detail.event.coordinatorName,
    coordinatorEmail: detail.event.coordinatorEmail,
    contactEmail: detail.event.contactEmail,
    contactPhone: detail.event.contactPhone,
    startDate: detail.event.startDate,
    endDate: detail.event.endDate,
    startTime: detail.event.startTime,
    endTime: detail.event.endTime,
    mode: detail.event.mode,
    onlineMeetingUrl: detail.event.onlineMeetingUrl,
    meetingUrlVisibility: detail.event.meetingUrlVisibility,
    capacity: detail.event.capacity,
    unlimitedCapacity: detail.event.unlimitedCapacity,
    registrationOpenAt: detail.event.registrationOpenAt,
    registrationClosedAt: detail.event.registrationClosedAt,
    eligibility: detail.event.eligibility,
    registrationStatusOverride: 'AUTO',
    translations: {
      en: Object.assign({}, detail.translations.en, { title: 'Copy of ' + (detail.translations.en.title || 'event') }),
      my: Object.assign({}, detail.translations.my, { title: 'Salinan ' + (detail.translations.my.title || 'program') })
    },
    settings: { defaultLanguage: detail.settings.DefaultLanguage }
  };
  var created = saveEvent_(session, payload);
  audit_(session, 'EVENT_DUPLICATE', 'EVENT', created.event.eventID, { source: eventID }, null);
  return created;
}

/* ------------------------------------------------------------- assignments */

function saveEventAssignment_(session, input) {
  Perm.assertCapability(session, 'event.assign');
  var eventID = String((input && input.eventID) || '');
  var userID = String((input && input.userID) || '');
  var context = loadEventContext_();
  if (!mapById_(context.events, 'EventID')[eventID]) throw new AppError_('Event not found.', 'NOT_FOUND');
  var user = mapById_(readTable_('users'), 'UserID')[userID];
  if (!user) throw new AppError_('User not found.', 'NOT_FOUND');
  if (['SUPER_ADMIN', 'PPS_ADMIN'].indexOf(String(user.Role)) !== -1) {
    return { skipped: true, reason: 'Global roles already have access to every event.' };
  }

  var existing = (context.assignments || []).filter(function (row) {
    return String(row.EventID) === eventID && String(row.UserID) === userID;
  })[0];

  if (existing) {
    updateRecord_('eventAssignments', existing.AssignmentID, { Status: 'ACTIVE', AssignedAt: nowIso_(), AssignedBy: session.userID });
    return { assignmentID: existing.AssignmentID, reactivated: true };
  }

  var record = {
    AssignmentID: newId_('ASG'),
    EventID: eventID,
    UserID: userID,
    AssignmentRole: String((input && input.role) || 'COORDINATOR').toUpperCase(),
    AssignedBy: session.userID,
    AssignedAt: nowIso_(),
    Status: 'ACTIVE'
  };
  insertRecord_('eventAssignments', record);
  audit_(session, 'EVENT_ASSIGN', 'EVENT', eventID, null, { userID: userID });
  bumpRevision_(session.userID);
  return record;
}

function removeEventAssignment_(session, input) {
  Perm.assertCapability(session, 'event.assign');
  var assignmentID = String((input && input.assignmentID) || '');
  var existing = getRecord_('eventAssignments', assignmentID);
  if (!existing) throw new AppError_('Assignment not found.', 'NOT_FOUND');
  updateRecord_('eventAssignments', assignmentID, { Status: 'REMOVED', AssignedAt: nowIso_() });
  audit_(session, 'EVENT_UNASSIGN', 'EVENT', existing.EventID, { userID: existing.UserID }, null);
  bumpRevision_(session.userID);
  return { removed: true };
}

/* ------------------------------------------------------- public projection */

function publicEvent_(slug, langPreference, options) {
  var opts = options || {};
  var wanted = String(slug || '').trim().toLowerCase();
  if (!wanted) throw new AppError_('Event not found.', 'NOT_FOUND');

  var context = loadEventContext_();
  var event = (context.events || []).filter(function (row) {
    return String(row.Slug || '').toLowerCase() === wanted;
  })[0];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var storedStatus = String(event.LifecycleStatus || '').toUpperCase();
  if (!opts.allowUnpublished &&
      (storedStatus === 'DRAFT' || storedStatus === 'ARCHIVED' || storedStatus === 'CANCELLED')) {
    // Draft, archived and cancelled events are never publicly readable.
    throw new AppError_('This event is not open to the public.', 'NOT_FOUND');
  }

  var index = translationsIndex_(context);
  var eventSettings = settingsIndex_(context)[String(event.EventID)] || null;
  var settings = serialiseEventSettings_(eventSettings);
  var lang = assertLanguage_(langPreference || settings.DefaultLanguage || systemDefaultLanguage_());
  var fallback = lang === 'en' ? 'my' : 'en';
  var translation = pickTranslation_(index, event.EventID, lang, fallback);
  var counts = eventCounts_(context.registrations, [event.EventID])[String(event.EventID)] || { confirmed: 0, waitlist: 0, cancelled: 0 };
  var state = registrationState_(event, counts.confirmed);
  var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;
  var remaining = capacity === null ? null : Math.max(capacity - counts.confirmed, 0);

  var resources = (context.resources || []).filter(function (resource) {
    return String(resource.EventID) === String(event.EventID) && String(resource.Status || 'ACTIVE').toUpperCase() !== 'DELETED';
  }).filter(function (resource) {
    if (opts.allowUnpublished) return true;
    return String(resource.Visibility).toUpperCase() === 'PUBLIC';
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });

  var poster = resources.filter(function (resource) { return String(resource.ResourceType) === 'POSTER'; })[0] || null;
  var publicResources = settings.ShowMaterials ? resources.map(function (resource) {
    return {
      resourceID: resource.ResourceID,
      title: lang === 'my' && resource.TitleMY ? resource.TitleMY : resource.Title,
      type: resource.ResourceType,
      mimeType: resource.MimeType,
      externalUrl: resource.ExternalUrl || '',
      viewUrl: resource.DriveFileID ? driveViewUrl_(resource.DriveFileID) : (resource.ExternalUrl || ''),
      isImage: String(resource.MimeType || '').indexOf('image/') === 0,
      isPdf: String(resource.MimeType || '') === 'application/pdf'
    };
  }) : [];

  var fields = (context.fields || []).filter(function (field) {
    return String(field.EventID) === String(event.EventID) && isTrue_(field.Active);
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });

  var names = [];
  if (settings.ShowParticipantNames && settings.ConsentPublicNames) {
    names = (context.registrations || []).filter(function (registration) {
      return String(registration.EventID) === String(event.EventID) &&
        String(registration.Status).toUpperCase() === 'CONFIRMED' &&
        isTrue_(registration.ConsentPublicName);
    }).map(function (registration) { return maskName_(registration.FullName); }).slice(0, 200);
  }

  return {
    event: {
      slug: event.Slug,
      type: event.EventType,
      organizer: event.Organizer,
      coOrganizer: event.CoOrganizer,
      coordinatorName: event.CoordinatorName,
      contactEmail: event.ContactEmail,
      contactPhone: event.ContactPhone,
      startDate: event.StartDate,
      endDate: event.EndDate,
      startTime: event.StartTime,
      endTime: event.EndTime,
      timeZone: event.TimeZone || CONFIG.TIMEZONE,
      mode: event.Mode,
      title: translation.title,
      summary: translation.summary,
      description: translation.description,
      objectives: translation.objectives,
      registrationInstructions: translation.registrationInstructions,
      venueName: translation.venueName,
      venueAddress: translation.venueAddress,
      mapsUrl: translation.mapsUrl,
      itinerary: translation.itinerary,
      targetGroups: translation.targetGroups ? String(translation.targetGroups).split(',') : [],
      lifecycleStatus: effectiveLifecycleStatus_(event),
      registrationStatus: state.status,
      registrationReason: state.reason
    },
    language: lang,
    defaultLanguage: settings.DefaultLanguage,
    preview: !!opts.allowUnpublished,
    storedStatus: storedStatus,
    settings: {
      showPoster: settings.ShowPoster,
      showParticipantNames: settings.ShowParticipantNames && settings.ConsentPublicNames,
      showRegistrationCount: settings.ShowRegistrationCount,
      showRemainingSeats: settings.ShowRemainingSeats,
      showClosingDate: settings.ShowClosingDate,
      showMaterials: settings.ShowMaterials,
      calendarEnabled: settings.CalendarEnabled,
      waitingListEnabled: settings.WaitingListEnabled,
      attendanceEnabled: settings.AttendanceEnabled
    },
    registration: {
      capacity: settings.ShowRegistrationCount ? capacity : null,
      confirmed: settings.ShowRegistrationCount ? counts.confirmed : null,
      remainingSeats: settings.ShowRemainingSeats ? remaining : null,
      waitlist: settings.WaitingListEnabled ? counts.waitlist : null,
      closesAt: settings.ShowClosingDate ? event.RegistrationClosedAt : null,
      opensAt: event.RegistrationOpenAt || null,
      status: state.status,
      utilization: (settings.ShowRegistrationCount && capacity) ? Math.min(Math.round((counts.confirmed / capacity) * 100), 100) : null
    },
    poster: poster ? { url: driveViewUrl_(poster.DriveFileID), title: poster.Title } : null,
    resources: publicResources,
    participantNames: names,
    fields: fields.map(function (field) { return publicField_(field, lang); }),
    contacts: {
      email: event.ContactEmail,
      phone: event.ContactPhone,
      organiser: event.Organizer,
      supportEmail: supportEmail_()
    }
  };
}

function publicField_(field, lang) {
  var options = parseJsonSafe_(field.OptionsJSON, []);
  if (String(field.FieldKey) === 'category') options = masterLabels_(readTable_('masterData'), 'PARTICIPANT_CATEGORY', lang);
  if (String(field.FieldKey) === 'faculty') options = masterLabels_(readTable_('masterData'), 'FACULTY', lang);
  return {
    fieldKey: field.FieldKey,
    label: lang === 'my' ? (field.LabelMY || field.LabelEN) : field.LabelEN,
    type: field.FieldType,
    required: isTrue_(field.Required),
    options: options,
    help: lang === 'my' ? (field.HelpMY || field.HelpEN || '') : (field.HelpEN || ''),
    placeholder: lang === 'my' ? (field.PlaceholderMY || field.PlaceholderEN || '') : (field.PlaceholderEN || ''),
    order: Number(field.DisplayOrder) || 0,
    core: CONFIG.CORE_FIELDS.indexOf(String(field.FieldKey)) !== -1
  };
}

function masterLabels_(masterData, category, lang) {
  return (masterData || []).filter(function (row) {
    return String(row.Category) === category && (row.Active === null || row.Active === undefined || isTrue_(row.Active));
  }).sort(function (a, b) { return Number(a.SortOrder) - Number(b.SortOrder); })
    .map(function (row) {
      return { value: row.Code, label: lang === 'my' ? (row.LabelMY || row.LabelEN) : row.LabelEN };
    });
}

function driveViewUrl_(fileID) {
  if (!fileID) return '';
  return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(fileID) + '&sz=w1600';
}

/** Public event list for the default landing page (published events only). */
function publicEventList_() {
  var context = loadEventContext_();
  var translations = translationsIndex_(context);
  var settingsMap = settingsIndex_(context);
  var counts = eventCounts_(context.registrations);
  var now = new Date();
  return context.events.filter(function (event) {
    var status = String(event.LifecycleStatus || '').toUpperCase();
    if (status !== 'PUBLISHED') return false;
    var effective = effectiveLifecycleStatus_(event, now);
    return effective === 'PUBLISHED' || effective === 'ONGOING';
  }).sort(function (a, b) {
    return String(a.StartDate || '') < String(b.StartDate || '') ? -1 : 1;
  }).map(function (event) {
    var eventSettings = settingsMap[String(event.EventID)];
    var lang = eventSettings ? String(eventSettings.DefaultLanguage || 'en') : 'en';
    var summary = eventSummary_(event, translations, eventSettings, counts[String(event.EventID)], lang);
    var poster = (context.resources || []).filter(function (resource) {
      return String(resource.EventID) === String(event.EventID) &&
        String(resource.ResourceType) === 'POSTER' &&
        String(resource.Visibility).toUpperCase() === 'PUBLIC' &&
        String(resource.Status || 'ACTIVE').toUpperCase() !== 'DELETED';
    })[0];
    return {
      slug: summary.slug,
      title: summary.title,
      summary: summary.summary,
      type: summary.type,
      startDate: summary.startDate,
      endDate: summary.endDate,
      startTime: summary.startTime,
      endTime: summary.endTime,
      mode: summary.mode,
      registrationStatus: summary.registrationStatus,
      posterUrl: poster ? driveViewUrl_(poster.DriveFileID) : ''
    };
  });
}
