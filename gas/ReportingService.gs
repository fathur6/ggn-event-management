/**
 * ReportingService.gs — dashboard KPIs, event analytics and exports.
 *
 * Every figure is computed from the live tables at request time and filtered by
 * the caller's visible events, so a coordinator's dashboard never counts
 * another coordinator's participants.
 */

function dashboard_(session, options) {
  var opts = options || {};
  var context = loadEventContext_();
  var allowed = Perm.visibleEventIDs(session, context);
  var translations = translationsIndex_(context);
  var settingsMap = settingsIndex_(context);
  var counts = eventCounts_(context.registrations);
  var attendanceByEvent = {};
  readTable_('attendance').forEach(function (mark) {
    var key = String(mark.EventID);
    if (!attendanceByEvent[key]) attendanceByEvent[key] = { present: 0, absent: 0 };
    var status = String(mark.Status || '').toUpperCase();
    if (status === 'PRESENT') attendanceByEvent[key].present += 1;
    else if (status === 'ABSENT') attendanceByEvent[key].absent += 1;
  });

  var today = todayIso_();
  var events = (context.events || []).filter(function (event) {
    if (!allowed[event.EventID]) return false;
    if (opts.type && String(event.EventType).toUpperCase() !== String(opts.type).toUpperCase()) return false;
    if (opts.organizer && String(event.Organizer || '').toLowerCase() !== String(opts.organizer).toLowerCase()) return false;
    if (opts.from && String(event.StartDate || '') < opts.from) return false;
    if (opts.to && String(event.StartDate || '') > opts.to) return false;
    return true;
  });

  var kpi = {
    totalEvents: 0,
    upcoming: 0,
    openForRegistration: 0,
    ongoing: 0,
    completed: 0,
    cancelled: 0,
    draft: 0,
    archived: 0,
    totalRegistered: 0,
    availableSeats: 0,
    capacityTotal: 0,
    attendanceRate: null,
    confirmedTotal: 0,
    waitlistTotal: 0
  };

  var upcoming = [];
  var fullList = [];
  var closingSoon = [];
  var attendancePresent = 0;
  var attendanceMarked = 0;
  var perEvent = [];

  events.forEach(function (event) {
    var lifecycle = effectiveLifecycleStatus_(event);
    var stored = String(event.LifecycleStatus || '').toUpperCase();
    var count = counts[String(event.EventID)] || { confirmed: 0, waitlist: 0, cancelled: 0 };
    var summary = eventSummary_(event, translations, settingsMap[String(event.EventID)], count, 'en');
    var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;

    if (stored === 'DRAFT') kpi.draft += 1;
    if (stored === 'ARCHIVED') { kpi.archived += 1; return; }
    kpi.totalEvents += 1;
    if (stored === 'CANCELLED') kpi.cancelled += 1;
    if (lifecycle === 'PUBLISHED' || lifecycle === 'ONGOING') {
      kpi.confirmedTotal += count.confirmed;
      kpi.waitlistTotal += count.waitlist;
    }
    if (lifecycle === 'ONGOING') kpi.ongoing += 1;
    if (lifecycle === 'COMPLETED') kpi.completed += 1;
    if (summary.registrationStatus === 'OPEN' || summary.registrationStatus === 'FULL') kpi.openForRegistration += 1;
    if (lifecycle === 'PUBLISHED' && String(event.StartDate || '') >= today) {
      kpi.upcoming += 1;
      upcoming.push(summary);
    }
    if (capacity !== null && (summary.registrationStatus === 'OPEN' || summary.registrationStatus === 'FULL')) {
      kpi.capacityTotal += capacity;
      kpi.availableSeats += Math.max(capacity - count.confirmed, 0);
    }
    if (capacity !== null && capacity > 0 && count.confirmed / capacity >= 0.9 && lifecycle !== 'COMPLETED' && lifecycle !== 'CANCELLED') {
      fullList.push(summary);
    }
    if (summary.registrationStatus === 'OPEN' && event.RegistrationClosedAt) {
      var closes = new Date(String(event.RegistrationClosedAt).replace(' ', 'T'));
      var days = Math.ceil((closes.getTime() - Date.now()) / 86400000);
      if (days >= 0 && days <= 7) {
        closingSoon.push({ event: summary, daysLeft: days });
      }
    }
    var mark = attendanceByEvent[String(event.EventID)];
    if (mark) {
      attendancePresent += mark.present;
      attendanceMarked += mark.present + mark.absent;
    }
    perEvent.push(summary);
  });

  kpi.totalRegistered = (context.registrations || []).filter(function (registration) {
    return allowed[registration.EventID] && String(registration.Status).toUpperCase() === 'CONFIRMED';
  }).length;
  kpi.attendanceRate = attendanceMarked ? Math.round((attendancePresent / attendanceMarked) * 100) : null;

  upcoming.sort(function (a, b) { return String(a.startDate) < String(b.startDate) ? -1 : 1; });
  closingSoon.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
  fullList.sort(function (a, b) { return (b.utilization || 0) - (a.utilization || 0); });

  var recent = (context.registrations || []).filter(function (registration) {
    return allowed[registration.EventID];
  }).sort(function (a, b) {
    return String(a.SubmittedAt || '') > String(b.SubmittedAt || '') ? -1 : 1;
  }).slice(0, 12).map(function (registration) {
    var event = mapById_(context.events, 'EventID')[String(registration.EventID)];
    return {
      registrationID: registration.RegistrationID,
      referenceNo: registration.ReferenceNo,
      fullName: registration.FullName,
      eventID: registration.EventID,
      eventTitle: event ? pickTranslation_(translations, event.EventID, 'en', 'my').title : '',
      status: registration.Status,
      submittedAt: registration.SubmittedAt
    };
  });

  var categoryDistribution = {};
  var facultyDistribution = {};
  (context.registrations || []).forEach(function (registration) {
    if (!allowed[registration.EventID]) return;
    if (String(registration.Status).toUpperCase() !== 'CONFIRMED') return;
    var category = String(registration.Category || 'UNSPECIFIED');
    var faculty = String(registration.Faculty || 'UNSPECIFIED');
    categoryDistribution[category] = (categoryDistribution[category] || 0) + 1;
    facultyDistribution[faculty] = (facultyDistribution[faculty] || 0) + 1;
  });

  return {
    kpi: kpi,
    upcoming: upcoming.slice(0, 8),
    events: perEvent,
    recentRegistrations: recent,
    capacityAlerts: fullList.slice(0, 6),
    deadlines: closingSoon.slice(0, 6),
    distribution: {
      category: toDistribution_(categoryDistribution, 'PARTICIPANT_CATEGORY', 'en'),
      faculty: toDistribution_(facultyDistribution, 'FACULTY', 'en')
    },
    attendance: { present: attendancePresent, marked: attendanceMarked, rate: kpi.attendanceRate },
    generatedAt: nowIso_(),
    revision: getRevision_()
  };
}

function toDistribution_(counts, masterCategory, lang) {
  var master = readTable_('masterData').filter(function (row) {
    return String(row.Category) === masterCategory;
  });
  var labels = {};
  master.forEach(function (row) {
    labels[String(row.Code)] = lang === 'my' ? (row.LabelMY || row.LabelEN) : row.LabelEN;
  });
  var total = Object.keys(counts).reduce(function (acc, key) { return acc + counts[key]; }, 0);
  return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (key) {
    return {
      key: key,
      label: labels[key] || key.replace(/_/g, ' ').toLowerCase(),
      count: counts[key],
      percent: total ? Math.round((counts[key] / total) * 100) : 0
    };
  });
}

function eventReport_(session, eventID) {
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'report.view') &&
      !Perm.canEventCapability(session, context, eventID, 'registration.view')) {
    throw new AppError_('Your role cannot view this report.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[String(eventID)];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  var translation = pickTranslation_(translationsIndex_(context), eventID, 'en', 'my');
  var settings = serialiseEventSettings_(settingsIndex_(context)[eventID]);

  var registrations = (context.registrations || []).filter(function (row) {
    return String(row.EventID) === String(eventID);
  });
  var confirmed = registrations.filter(function (row) { return String(row.Status).toUpperCase() === 'CONFIRMED'; });
  var waitlist = registrations.filter(function (row) { return String(row.Status).toUpperCase() === 'WAITLIST'; });
  var cancelled = registrations.filter(function (row) { return String(row.Status).toUpperCase() === 'CANCELLED'; });
  var capacity = isTrue_(event.UnlimitedCapacity) ? null : Number(event.Capacity) || 0;

  var byDay = {};
  confirmed.forEach(function (row) {
    var day = String(row.SubmittedAt || '').slice(0, 10);
    if (!day) return;
    byDay[day] = (byDay[day] || 0) + 1;
  });
  var trend = Object.keys(byDay).sort().map(function (day) { return { date: day, count: byDay[day] }; });

  var marks = readTable_('attendance').filter(function (mark) { return String(mark.EventID) === String(eventID); });
  var present = marks.filter(function (mark) { return String(mark.Status).toUpperCase() === 'PRESENT'; }).length;
  var absent = marks.filter(function (mark) { return String(mark.Status).toUpperCase() === 'ABSENT'; }).length;

  var categoryCounts = {};
  var facultyCounts = {};
  confirmed.forEach(function (row) {
    categoryCounts[String(row.Category || 'UNSPECIFIED')] = (categoryCounts[String(row.Category || 'UNSPECIFIED')] || 0) + 1;
    facultyCounts[String(row.Faculty || 'UNSPECIFIED')] = (facultyCounts[String(row.Faculty || 'UNSPECIFIED')] || 0) + 1;
  });

  return {
    event: {
      eventID: event.EventID,
      slug: event.Slug,
      title: translation.title,
      startDate: event.StartDate,
      endDate: event.EndDate,
      organizer: event.Organizer,
      mode: event.Mode,
      lifecycleStatus: effectiveLifecycleStatus_(event),
      capacity: capacity,
      unlimitedCapacity: isTrue_(event.UnlimitedCapacity)
    },
    summary: {
      total: registrations.length,
      confirmed: confirmed.length,
      waitlist: waitlist.length,
      cancelled: cancelled.length,
      remainingSeats: capacity === null ? null : Math.max(capacity - confirmed.length, 0),
      registrationRate: capacity ? Math.min(Math.round((confirmed.length / capacity) * 100), 100) : null,
      attendanceRate: (present + absent) ? Math.round((present / (present + absent)) * 100) : null,
      present: present,
      absent: absent,
      attendanceEnabled: settings.AttendanceEnabled
    },
    distribution: {
      category: toDistribution_(categoryCounts, 'PARTICIPANT_CATEGORY', 'en'),
      faculty: toDistribution_(facultyCounts, 'FACULTY', 'en')
    },
    trend: trend,
    generatedAt: nowIso_()
  };
}

function exportParticipants_(session, input) {
  var eventID = String((input && input.eventID) || '');
  var context = loadEventContext_();
  if (!Perm.canEventCapability(session, context, eventID, 'registration.export')) {
    throw new AppError_('Your role cannot export participant data.', 'FORBIDDEN');
  }
  var event = mapById_(context.events, 'EventID')[eventID];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');

  var statusFilter = String((input && input.status) || '').toUpperCase();
  var fields = (context.fields || []).filter(function (field) {
    return String(field.EventID) === eventID && CONFIG.CORE_FIELDS.indexOf(String(field.FieldKey)) === -1;
  }).sort(function (a, b) { return Number(a.DisplayOrder) - Number(b.DisplayOrder); });
  var byFieldID = mapById_(fields, 'FieldID');

  var responses = {};
  readTable_('registrationResponses').forEach(function (row) {
    if (String(row.EventID) !== eventID) return;
    if (!responses[row.RegistrationID]) responses[row.RegistrationID] = {};
    var field = byFieldID[String(row.FieldID)];
    responses[row.RegistrationID][field ? field.LabelEN : row.FieldKey] = row.Value;
  });

  var marks = {};
  readTable_('attendance').forEach(function (mark) {
    if (String(mark.EventID) !== eventID) return;
    marks[String(mark.RegistrationID)] = String(mark.Status || '').toUpperCase();
  });

  var rows = (context.registrations || []).filter(function (registration) {
    if (String(registration.EventID) !== eventID) return false;
    if (statusFilter && String(registration.Status).toUpperCase() !== statusFilter) return false;
    return true;
  }).sort(function (a, b) {
    return String(a.SubmittedAt || '') < String(b.SubmittedAt || '') ? -1 : 1;
  });

  var headers = ['Reference', 'Full name', 'Email', 'Telephone', 'Category', 'Faculty / organisation', 'Matric / staff number', 'Status', 'Language', 'Submitted at', 'Attendance', 'Check-in at', 'Remarks']
    .concat(fields.map(function (field) { return field.LabelEN; }));

  var lines = [headers.map(escapeCsv_).join(',')];
  rows.forEach(function (registration) {
    var extra = responses[registration.RegistrationID] || {};
    var row = [
      registration.ReferenceNo,
      registration.FullName,
      registration.Email,
      registration.Phone,
      registration.Category,
      registration.Faculty,
      registration.MatricStaffNo,
      registration.Status,
      registration.PreferredLanguage,
      registration.SubmittedAt,
      marks[String(registration.RegistrationID)] || 'NOT_RECORDED',
      '',
      registration.Remarks
    ].concat(fields.map(function (field) { return extra[field.LabelEN] || ''; }));
    lines.push(row.map(escapeCsv_).join(','));
  });

  var filename = 'participants-' + (event.Slug || eventID) + '-' + todayIso_() + '.csv';
  audit_(session, 'PARTICIPANT_EXPORT', 'EVENT', eventID, null, { rows: rows.length });
  return {
    filename: filename,
    mimeType: 'text/csv;charset=utf-8;',
    content: '\ufeff' + lines.join('\r\n'),
    rows: rows.length
  };
}

function exportSummary_(session, eventID) {
  var report = eventReport_(session, eventID);
  var lines = [];
  lines.push('GGN Event Management — event report');
  lines.push('');
  lines.push('Event,' + escapeCsv_(report.event.title));
  lines.push('Public link,' + escapeCsv_(report.event.slug));
  lines.push('Dates,' + escapeCsv_(report.event.startDate + ' to ' + report.event.endDate));
  lines.push('Organiser,' + escapeCsv_(report.event.organizer));
  lines.push('');
  lines.push('Metric,Value');
  lines.push('Total registrations,' + report.summary.total);
  lines.push('Confirmed,' + report.summary.confirmed);
  lines.push('Waiting list,' + report.summary.waitlist);
  lines.push('Cancelled,' + report.summary.cancelled);
  lines.push('Capacity,' + (report.summary.capacity === null ? 'Unlimited' : report.summary.capacity));
  lines.push('Remaining seats,' + (report.summary.remainingSeats === null ? 'n/a' : report.summary.remainingSeats));
  lines.push('Registration rate,' + (report.summary.registrationRate === null ? 'n/a' : report.summary.registrationRate + '%'));
  lines.push('Attendance rate,' + (report.summary.attendanceRate === null ? 'n/a' : report.summary.attendanceRate + '%'));
  lines.push('');
  lines.push('Category,Count');
  report.distribution.category.forEach(function (row) {
    lines.push([escapeCsv_(row.label), row.count].join(','));
  });
  lines.push('');
  lines.push('Faculty / organisation,Count');
  report.distribution.faculty.forEach(function (row) {
    lines.push([escapeCsv_(row.label), row.count].join(','));
  });
  audit_(session, 'REPORT_EXPORT', 'EVENT', String(eventID), null, null);
  return {
    filename: 'event-summary-' + String(eventID) + '-' + todayIso_() + '.csv',
    mimeType: 'text/csv;charset=utf-8;',
    content: '\ufeff' + lines.join('\r\n')
  };
}
