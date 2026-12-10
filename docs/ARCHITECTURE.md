# Architecture

## Why this shape

The three reference GGN modules proved that a single Apps Script project can
serve a credible institutional application. They also exposed four weaknesses
that become expensive at scale:

1. **Monolithic HTML.** `Scripts.html` in the collaboration module is 704 KB and
   `Circulation.html` in the meeting module is 148 KB. A single page module is
   merged into one file, so every edit risks the whole surface.
2. **Handlers growing inside one script file.** `Code.js` in the programme
   monitoring module is 161 KB, mixing routing, spreadsheet access, PDF design
   and authorisation.
3. **Authorisation by role flags and hard-coded email lists** rather than one
   authoritative capability matrix with event-level scope.
4. **Business decisions taken from cached or client-supplied counts**, which is
   unsafe for capacity-limited registration.

GGN Event Management keeps the proven parts — owner execution with a private
workbook, an allowlisted API, a Users registry as the authorisation source of
truth, header-based sheet access — and replaces the weak parts.

## Layers

```
Browser (HtmlService)
  AdminIndex.html ── Styles / Brand / I18n / Core / AdminApp / Page*.html
  PublicIndex.html ── Styles / PublicStyles / Brand / I18n / Core / PublicApp
        │
        │ google.script.run  (one allowlisted entry point per surface)
        ▼
Api.gs
  apiCall(fn, payload)        administrative surface
  apiCallUpload(fn, payload, blob)
  publicCall(fn, payload)     anonymous registration surface
        │
        ▼
Auth.gs ── Permissions.gs        identity + capability + event scope
        │
        ▼
Services                          Event / Registration / Participant (in
                                   RegistrationService) / Resource / Calendar /
                                   Email / Reporting / User / Settings
        │
        ▼
Database.gs ── Migration.gs        header-mapped Sheets access, locks,
                                   formula guards, idempotent schema
        │
        ▼
Google Sheets (one workbook) + Google Drive (materials) + Gmail (MailApp)
```

### Frontend

- **No framework and no CDN.** The portal must work inside the Apps Script
  sandbox and on a locked-down browser. Everything is plain JavaScript.
- **Hash routing.** `#/events`, `#/events/EVT-…`, `#/participants?event=…`.
  The iframe URL never changes, so no navigation can produce a blank page.
- **Page modules register themselves** on `App.pages`. `AdminApp.html` owns the
  shell, the router and shared state; each `Page*.html` owns one screen.
- **One dictionary** (`I18n.html`) with `en` and `my` tables. A test asserts
  that every English key has a Bahasa Melayu counterpart.
- **Server-rendered public pages.** `doGet` resolves the event before HTML is
  returned, so a participant never sees a shell that then fails to load data.

### Backend

| File | Responsibility |
| --- | --- |
| `Code.js` | `doGet` routing, template bootstrap, access screens |
| `Api.gs` | the only reachable functions; explicit allowlists |
| `Auth.gs` | Google identity, owner guard, external staff code sign-in |
| `Permissions.gs` | pure capability matrix, visible-event sets, navigation |
| `Database.gs` | read/write helpers, per-execution cache, script lock |
| `Migration.gs` | schema creation, seed data, backup, version log |
| `EventService.gs` | event CRUD, lifecycle and registration status, public projection |
| `RegistrationService.gs` | registration transaction, validation, attendance |
| `ResourceService.gs` | Drive upload, visibility, permission-checked streaming |
| `CalendarService.gs` | ICS generation and Google Calendar links |
| `EmailService.gs` | bilingual templates, quota handling, email log |
| `ReportingService.gs` | dashboard, event report, CSV exports |
| `UserService.gs` | users, roles, permissions, last-admin protection |
| `SettingsService.gs` | settings, lookup lists, validation |
| `Audit.gs` | audit trail with participant privacy |

## Request lifecycle (registration)

```
POST-equivalent google.script.run
  publicCall('publicRegister', payload)
    ├─ rate limit per email (CacheService)
    ├─ withLock_ (LockService script lock, released in finally)
    │    ├─ load event, settings, fields, registrations (cached per execution)
    │    ├─ reject drafts/archived/cancelled
    │    ├─ validate every answer against the event's own form
    │    ├─ idempotency key lookup
    │    ├─ duplicate email lookup
    │    ├─ recompute confirmed seats from the sheet
    │    ├─ waiting list decision
    │    ├─ insert registration + responses, bump revision, audit
    │    └─ return committed outcome
    ├─ release lock
    └─ send confirmation email (failure is logged, never rolled back)
```

Capacity is therefore decided inside the lock from freshly read rows, not from
the number the browser displayed. `Utilities.getUuid()`-based ids and
`LockService` are the only concurrency primitives Apps Script offers; the tests
assert the recount behaviour directly.

## Data access rules

- Columns are resolved **by header name** on every write. Reordering columns in
  the spreadsheet cannot corrupt data.
- Values beginning with `= + @ tab CR` are prefixed with an apostrophe before
  they reach a cell, and CSV exports apply the same guard.
- Reads are cached for one execution only. No cache is ever used to authorise a
  request or to decide capacity.
- Every mutation runs inside `withLock_` and bumps a monotonic data revision.

## Status model

Two independent lifecycles:

```
Event:        DRAFT → PUBLISHED → (ONGOING → COMPLETED, derived) → ARCHIVED
                            ↘ CANCELLED

Registration: NOT_OPEN → OPEN → FULL → CLOSED   (WAITLIST when enabled)
```

`ONGOING` and `COMPLETED` are *derived* from the event dates at read time; the
sheet keeps `PUBLISHED` so nothing has to be rewritten when time passes. An
event that has already ended reports `CLOSED` for registration even without an
explicit deadline.

## Deliberate trade-offs

| Decision | Reason | Cost |
| --- | --- | --- |
| Anonymous web app, owner execution | Participants rarely have Google accounts; the workbook must stay private | Administrators must be inside the Workspace domain (or use email-code sign-in) |
| Header-based Sheets access | Humans edit spreadsheets | Every read pulls the used range; large sheets are slower |
| Public pages rendered server-side | No blank flash, correct language on first paint | Language toggle reloads the page |
| Materials streamed through the app when private | No public Drive links for restricted files | 10 MB cap for in-app previews |
| QR code via an external image service, on click only | No QR encoder in the bundle | The public event URL is sent to that service when an administrator asks for a QR code |
| No auto-polling dashboard | Saves Apps Script quota | Administrators refresh manually |
