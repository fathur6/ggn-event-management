# GGN Event Management

A production-oriented event management module for the Graduate School (Pusat
Pengajian Siswazah, PPS), Universiti Sultan Zainal Abidin. It runs entirely on
Google Apps Script, Google Sheets and Google Drive, and provides two
interfaces from one deployment:

- an **administrative portal** for creating events, managing participants,
  materials, attendance and reporting;
- a **public registration portal** for participants, reachable at a stable
  event-specific link and available in English and Bahasa Melayu.

The module is designed so that PPS staff can run new workshops, seminars and
academic programmes without editing source code or redeploying.

## Highlights

| Area | What it does |
| --- | --- |
| Events | Full CRUD with draft → publish → ongoing → completed, archive and restore, six-step creation wizard, bilingual content, stable public slugs |
| Registration | Server-enforced capacity, waiting list, duplicate prevention, idempotency keys, `LockService` transaction, opaque confirmation tokens |
| Participants | Search, filters, pagination, manual entry, cancellation/restoration, CSV export with formula-injection protection |
| Materials | Drive-backed posters, booklets, slides and links with public / registered / admin visibility |
| Communication | Bilingual HTML confirmation email, participant-requested copies, reminders, email log, quota-aware failure handling |
| Calendar | Google Calendar link and downloadable `.ics` with correct Asia/Kuala_Lumpur conversion |
| Reporting | Dashboard KPIs, capacity alerts, deadlines, distributions, registration trend, attendance rate, printable reports |
| Administration | Configurable roles and permissions, users, lookup lists, branding, defaults, audit log |
| Security | Allowlisted API, server-side RBAC, event-level scoping, hashed tokens, private Drive files, formula-injection guards |

## Repository layout

```
gas/                  Apps Script backend and HTML frontend (deployable root)
  Code.js             web app routing
  Api.gs              allowlisted browser API (admin + public)
  Auth.gs             identity resolution, external staff sign-in
  Permissions.gs      pure RBAC and event scoping
  Database.gs         header-mapped Sheets access, locks, formula guards
  Migration.gs        versioned, idempotent schema setup
  EventService.gs     events, lifecycle, public projection
  RegistrationService.gs  registration engine, capacity, attendance
  ResourceService.gs  Drive materials and permission-checked delivery
  CalendarService.gs  ICS and Google Calendar links
  EmailService.gs     bilingual transactional mail
  ReportingService.gs dashboard, reports, exports
  UserService.gs      users, roles, permissions
  SettingsService.gs  settings and lookup lists
  Audit.gs            privacy-aware audit trail
  Util.gs             validation and sanitisation
  *.html              design system, dictionary, router and page modules
assets/               approved Graduate School logo (source for inlining)
build/build.mjs       generates gas/Brand.html (logo data URI)
tests/                syntax check + in-memory Apps Script test suite
docs/                 architecture, schema, deployment, security, test report
```

## Quick start (developer)

```bash
node build/build.mjs          # regenerate the inlined brand asset
node tests/check-syntax.mjs   # parse every server file and inline script
node tests/run.mjs            # 45 business-logic / integration tests
```

No npm dependencies. Node 18+ is required.

## Deployment in short

1. Open the existing Apps Script project and confirm `.clasp.json` targets it.
2. Set Script Properties: `SPREADSHEET_ID` (required), `DRIVE_FOLDER_ID`,
   `SYSTEM_DEFAULT_LANG`, `SUPPORT_EMAIL`, `OWNER_VIEWER_EMAIL`.
3. `clasp push`, then run `initializeDatabase()` in the editor.
4. Run `setupInitialAdministrator('you@unisza.edu.my')`.
5. Publish the web app: execute as **the owner**, access **anyone**.
6. Open `/exec` with your UniSZA account and start creating events.

Full instructions, including how to keep an existing deployment URL, are in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layers, request flow, design decisions
- [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) — every worksheet and column
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — setup, deployment, upgrade, rollback
- [`docs/SECURITY.md`](docs/SECURITY.md) — identity model, threats, limitations
- [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md) — what was verified and what was not
- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) — administrator handbook

## Licence and ownership

Internal module of the UniSZA Graduate School GGN ecosystem. The reference
modules (`ggn-meeting-management`, `ggn-programme-monitoring`,
`ggn-international-collaborator`) were treated as read-only during development.
