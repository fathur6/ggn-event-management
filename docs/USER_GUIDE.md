# Administrator guide

Everything below happens in the browser. No source code, spreadsheet editing or
redeployment is needed for day-to-day operation.

## Signing in

Open the portal link (`…/exec`) in a browser signed in with your UniSZA Google
account. Accounts must be on the `@unisza.edu.my` domain and registered in
**Users & roles**. If you see an access screen, note the reason it shows — it
names the exact problem (account not registered, inactive, wrong account).

Staff outside the domain can use emailed sign-in codes only if PPS has enabled
`EXTERNAL_STAFF_SIGNIN` and registered the address.

## Creating an event

1. **Events → New event**.
2. **General** — English and/or Bahasa Melayu title, event type, organiser,
   contact. The public link slug is generated from the title and can be edited
   once; it stays fixed after publication.
3. **Schedule & venue** — dates, times, mode, venue and (for online/hybrid) the
   meeting link and who may see it.
4. **Registration** — capacity or unlimited, registration window, eligibility,
   instructions, target groups. The default form already contains name, email,
   telephone, category, faculty, matric/staff number and remarks. Add custom
   questions here.
5. **Poster & resources** — upload a poster (public visibility) and any booklet,
   slides or documents. Registered-only files stay private.
6. **Visibility** — decide what the public page shows: poster, counts, remaining
   seats, closing date, materials, participant names (masked, consent-based),
   confirmation email, calendar, waiting list, attendance.
7. **Preview & publish** — preview the exact participant page, then publish.

You can save a draft at any point. Drafts are never visible publicly, even if
somebody guesses the link.

## Sharing a registration link

On the event, use the link actions:

- **Copy registration link** — paste anywhere.
- **WhatsApp / Email** — pre-filled message with the link.
- **QR code** — generated on demand for posters and printed notices.

The link never changes, even if you edit the event title, dates or venue.

## Managing participants

**Participants → choose an event.**

- Search by name, email, phone, reference or matric/staff number.
- Filter by status, category, faculty, attendance or registration date.
- Open a record to view answers, edit details, cancel, restore or resend the
  confirmation.
- **Add participant** records walk-ins and telephone registrations. Capacity and
  duplicate rules still apply.
- **Export CSV** produces a spreadsheet-safe file (formula characters are
  neutralised).

Cancelling releases the seat immediately. Restoring a registration is refused
when the event is full unless a waiting list is enabled — in that case the
participant is restored onto the waiting list.

## Attendance

Enable attendance for the event first (event → Visibility → Attendance
recording), then use **Attendance** to mark present or absent. The check-in time
is recorded automatically. Export or print the attendance list from the same
screen or from Reports.

## Reports

**Reports → choose an event** shows totals, registration rate, remaining seats,
attendance rate, distribution by category and faculty, and registrations over
time. Export a summary, export the participant list, or print the report.

## Email

- Confirmation emails are sent automatically when enabled, in the participant's
  chosen language.
- Participants can request a copy from their confirmation page, limited to three
  sends per hour.
- **Participants → resend** issues a fresh confirmation with a new secure link.
- **Notifications** shows the remaining daily quota and recent delivery attempts,
  and can resend confirmations to every confirmed participant of an event (50
  per run).

A failed email never cancels a registration. If the quota is exhausted, the
registration is saved and the record shows `QUOTA` so you can resend later.

## Waiting list

When the event is full and the waiting list is enabled, new registrations are
stored as `WAITLIST`. They do not count towards capacity. Promote a participant
by cancelling a confirmed record and restoring the waiting one, or by raising
the capacity.

## Archiving

Published events are **archived**, never deleted, so participant records and
reports survive. Archived events stop serving the public page and can be
restored. Only drafts with no registrations can be deleted outright.

## Users and roles

| Role | Can do |
| --- | --- |
| Super Administrator | Everything, including users, roles and settings |
| PPS Administrator | All event, participant, material and reporting work |
| Event Coordinator | Only assigned events; participants, materials, attendance |
| Viewer | Read-only access to assigned events |

- Add an account with **Users & roles → Add user**. The email must match the
  Google account exactly.
- Coordinators and viewers need an **event assignment**; without one they see
  nothing.
- The last active Super Administrator cannot be deactivated or demoted.
- Deactivating an account blocks access immediately; history stays attributed.

## Settings

**Settings** covers application and organisation names, support contact,
default language, brand colours, event defaults, and the lookup lists (event
types, participant categories, faculties, target groups).

Editing a lookup label updates the interface everywhere. Items already used by an
event or registration are deactivated rather than deleted.

Deployment identifiers and security switches (spreadsheet id, Drive folder,
external sign-in) are shown read-only because they are managed in the Apps Script
project settings.

## Language

Every screen, message and email exists in English and Bahasa Melayu. Use the
**EN | MY** switch in the header. The public event page opens in the event's
default language and remembers the visitor's choice for that session.

## Audit log

**Audit log** records who changed what and when. Participant answers and contact
details are deliberately excluded; the log records which fields changed, not
their values.

## Common questions

**A participant says they registered but received no email.**
Open their record. If email status is `QUOTA` or `FAILED`, resend after the
quota resets. The registration itself is valid.

**Can I change the public link?**
Only before publication. After publication the slug is frozen so printed links
and QR codes keep working.

**Can two events run at once?**
Yes. Each published event has its own link and page; capacity and registrations
are tracked separately.

**Can participants see each other's names?**
Only if you enable it, only for participants who explicitly consented, and names
are always masked.
