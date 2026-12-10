/**
 * CalendarService.gs — calendar links and .ics generation.
 *
 * No calendar permission is requested or required: the participant receives a
 * pre-filled Google Calendar URL or a downloadable file and chooses what to do
 * with it. Times are converted to UTC so the appointment lands at the same
 * moment in Apple Calendar, Outlook and Google Calendar.
 */

function calendarEventData_(event, translation, registration) {
  var start = zonedInstant_(event.StartDate, event.StartTime || '09:00');
  var end = zonedInstant_(event.EndDate || event.StartDate, event.EndTime || '17:00');
  if (!start || !end) return null;
  if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + 60 * 60 * 1000);

  var mode = String(event.Mode || 'PHYSICAL').toUpperCase();
  var location = mode === 'ONLINE' ? 'Online' : (translation.venueName || '');
  if (translation.venueAddress && mode !== 'ONLINE') {
    location = location ? location + ', ' + translation.venueAddress : translation.venueAddress;
  }

  var descriptionParts = [];
  if (translation.summary) descriptionParts.push(translation.summary);
  if (registration && registration.ReferenceNo) {
    descriptionParts.push('Reference: ' + registration.ReferenceNo);
  }
  if (event.Organizer) descriptionParts.push('Organiser: ' + event.Organizer);
  if (event.ContactEmail) descriptionParts.push('Contact: ' + event.ContactEmail);

  return {
    uid: (registration && registration.RegistrationID ? registration.RegistrationID : event.EventID) + '@ggn-events.unisza.edu.my',
    sequence: 0,
    title: translation.title || event.Slug || 'Event',
    description: descriptionParts.join('\n\n'),
    location: location,
    start: start,
    end: end,
    organizerEmail: event.ContactEmail || supportEmail_(),
    organizerName: event.Organizer || CONFIG.ORGANISATION,
    url: event.Slug ? (ScriptApp.getService().getUrl() + '?page=register&event=' + encodeURIComponent(event.Slug)) : ''
  };
}

function formatUtcStamp_(date) {
  return Utilities.formatDate(date, 'UTC', "yyyyMMdd'T'HHmmss'Z'");
}

function googleCalendarUrl_(event, translation, registration) {
  var data = calendarEventData_(event, translation, registration);
  if (!data) return '';
  var params = [
    'action=TEMPLATE',
    'text=' + encodeURIComponent(data.title),
    'dates=' + formatUtcStamp_(data.start) + '/' + formatUtcStamp_(data.end),
    'details=' + encodeURIComponent(data.description),
    'location=' + encodeURIComponent(data.location),
    'ctz=' + encodeURIComponent(CONFIG.TIMEZONE)
  ];
  if (data.organizerEmail) params.push('sprop=' + encodeURIComponent('website:' + (data.url || getSetting_('WebsiteUrl', 'https://www.unisza.edu.my'))));
  return 'https://calendar.google.com/calendar/render?' + params.join('&');
}

function icsEscape_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/** RFC 5545 line folding: 75 octets per line, continuation starts with a space. */
function icsFold_(line) {
  var text = String(line);
  if (text.length <= 73) return text;
  var out = [];
  var current = '';
  for (var i = 0; i < text.length; i += 1) {
    current += text.charAt(i);
    if (current.length >= 73) {
      out.push(current);
      current = '';
    }
  }
  if (current) out.push(current);
  return out.join('\r\n ');
}

function buildIcs_(data) {
  if (!data) return '';
  var lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UniSZA Graduate School//GGN Event Management//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + icsEscape_(data.uid),
    'DTSTAMP:' + formatUtcStamp_(new Date()),
    'DTSTART:' + formatUtcStamp_(data.start),
    'DTEND:' + formatUtcStamp_(data.end),
    'SEQUENCE:' + (data.sequence || 0),
    'SUMMARY:' + icsEscape_(data.title),
    'DESCRIPTION:' + icsEscape_(data.description),
    'LOCATION:' + icsEscape_(data.location),
    'ORGANIZER;CN=' + icsEscape_(data.organizerName) + ':mailto:' + data.organizerEmail,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.map(icsFold_).join('\r\n') + '\r\n';
}

function eventIcsByToken_(token) {
  var registration = registrationByToken_(token);
  var context = loadEventContext_();
  var event = mapById_(context.events, 'EventID')[String(registration.EventID)];
  if (!event) throw new AppError_('Event not found.', 'NOT_FOUND');
  var lang = assertLanguage_(registration.PreferredLanguage || 'en');
  var translation = pickTranslation_(translationsIndex_(context), event.EventID, lang, 'en');
  var data = calendarEventData_(event, translation, registration);
  if (!data) throw new AppError_('This event has no usable date and time.', 'INVALID_STATE');
  return {
    filename: slugify_(translation.title || event.Slug || 'event') + '.ics',
    content: buildIcs_(data),
    googleUrl: googleCalendarUrl_(event, translation, registration)
  };
}

function calendarUrlForEvent_(session, eventID) {
  var context = loadEventContext_();
  if (!Perm.canViewEvent(session, context, eventID)) throw new AppError_('This event is not available to your account.', 'NOT_FOUND');
  var event = mapById_(context.events, 'EventID')[String(eventID)];
  var translation = pickTranslation_(translationsIndex_(context), eventID, 'en', 'my');
  return {
    googleUrl: googleCalendarUrl_(event, translation, null),
    ics: buildIcs_(calendarEventData_(event, translation, null))
  };
}
