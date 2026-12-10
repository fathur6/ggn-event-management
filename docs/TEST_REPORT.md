# Test report

Date: 10 December 2026
Module version: 1.0.0
Apps Script version created: 13
Deployment: `AKfycbx46zkyDXmV4-27K4axzrK6cSCRViOvbEY3xmtYsP47gZopaVi2qg8czLe9RVvQ2_Jf`

## Summary

| Layer | Result |
| --- | --- |
| Syntax of all 17 server files and 24 inline script blocks | PASS (`tests/check-syntax.mjs`, 40 blocks parsed) |
| Automated business-logic and integration tests | **51 passed, 0 failed** (`tests/run.mjs`) |
| Bilingual dictionary parity | PASS (every English key has a Bahasa Melayu value) |
| Live deployment access | **BLOCKED — owner authorisation outstanding** (see §4) |
| Live database initialisation | **NOT RUN** — requires the same owner action |
| Browser UAT with real accounts | **NOT RUN** — blocked by the above |

Nothing in this report claims a live verification that did not happen.

## 1. Automated tests (51)

The suite runs the real `gas/*.gs` files inside an in-memory Apps Script
environment (`tests/harness.mjs`) that implements Sheets, Properties, Locks,
Cache, Session, MailApp, DriveApp, ScriptApp and the `Utilities` functions the
module uses.

### Database and migration (4)
1. A worksheet that existed before setup is preserved with its rows.
2. `initializeDatabase()` creates the full schema (18 worksheets).
3. A second run applies no migration and adds no sheet (idempotent).
4. Seeding fills roles, permissions, master data and settings.

### Authentication and authorisation (6)
5. `setupInitialAdministrator` appoints exactly one Super Administrator and refuses a second run.
6. A registered domain account receives a session with navigation.
7. An unregistered domain account is denied (`NOT_REGISTERED`).
8. The deployment owner account is refused as a viewer (`OWNER_ACCOUNT`).
9. Setup and migration functions are unreachable through the browser API (`UNKNOWN_ENDPOINT`).
10. A viewer sees no unassigned events and cannot mutate an event (`FORBIDDEN`).

### Events and publication (6)
11. A new event is a draft, receives a slug and the seven default form fields.
12. A draft is not publicly readable.
13. Duplicate titles produce unique slugs.
14. An event missing a required field cannot be published (`NOT_READY`).
15. A complete event publishes and its slug is stable after editing.
16. The published page exposes privacy defaults (no names, correct status).

### Registration engine (12)
17. Public registration succeeds and returns a `GGN-…` reference and a 64-hex token.
18. The raw token never appears in the Registrations sheet.
19. A duplicate email for the same event is refused (`DUPLICATE`).
20. A repeated idempotency key returns the committed record without a second row.
21. The last seat cannot be oversold (`FULL`).
22. Overflow goes to the waiting list when enabled and is not counted as confirmed.
23. Registration is refused after the deadline (`CLOSED`).
24. Invalid input is rejected server-side (`VALIDATION`).
25. The confirmation endpoint returns only its own registration.
26. Invalid and expired tokens are refused (`INVALID_TOKEN` / `EXPIRED_TOKEN`).
27. A manual registration respects capacity and duplicates.
28. Attendance is recorded when enabled and refused when the event disables it.

### Email (3)
29. A confirmation is sent, logged in EmailLog and flagged `SENT`.
30. An exhausted quota leaves the registration committed with `EmailStatus = QUOTA`.
31. The sender identity and reference appear in the message (bilingual template).

### Calendar, export and reporting (5)
32. ICS output has `BEGIN:VCALENDAR`, a UTC `DTSTART`, a stable `UID` and a filename.
33. `escapeCsv_` neutralises `=`, `+`, `-` and `@` prefixes and quotes commas.
34. The participant export contains only the selected event.
35. Event report totals match the sheet (confirmed, cancelled, remaining seats).
36. Archived events stop serving the public page and can be restored.

### Settings, resources, audit (4)
37. Settings persist and invalid values are rejected (`#RRGGBB`, language, timezone).
38. Resource upload rejects a disallowed MIME type server-side.
39. A public poster is stored, marked public and appears on the public page.
40. The audit log records event creation without copying participant emails.

### Roles and lifecycle (3)
41. The last Super Administrator cannot be demoted (`LAST_SUPER_ADMIN`).
42. Role permissions can be changed, unknown permissions are rejected, and the Super Administrator role cannot lose settings/user management.
43. Lifecycle and registration statuses are computed independently for a completed event.

### Internationalisation (2)
44. All English keys exist in Bahasa Melayu; the dictionary has 496 keys.
45. Every translation key referenced by the HTML modules exists in the dictionary.
46. Every `include('X')` in a template resolves to a real partial, and the global `include()` helper exists (regression test for the first live run).
47. Drive folder links of every common shape reduce to the folder id.
48. Saving a folder link verifies access, stores the id and reports the folder name.
49. An inaccessible folder link is refused with an actionable message.

### Privacy (covered inside the tests above)
46. Token hashing, audit redaction and letter-mask privacy are asserted within the token, audit and public-projection tests.

## 2. Static checks

- `node tests/check-syntax.mjs` parses every `.gs`/`.js` file and every inline
  `<script>` block in the HTML partials: **40 blocks, 0 failures**.
- All 41 deployable files were pushed to the Apps Script project successfully,
  which confirms the file set and manifest are accepted.
- No secrets, spreadsheet ids, Drive ids or credentials are present in the
  repository; identifiers live in Script Properties.

## 3. What the automated tests cannot cover

The harness is not Apps Script. The following are therefore untested and must be
covered by the UAT checklist in `DEPLOYMENT.md` §7:

- real Google OAuth consent and Workspace identity disclosure;
- `Google Drive` sharing behaviour and Workspace link-sharing policy;
- real Gmail delivery, rendering and quota accounting;
- HtmlService template evaluation (`<?= ?>` scriptlets) inside the browser;
- responsive layout, keyboard focus order and mobile behaviour;
- actual `LockService` contention between two concurrent browser sessions
  (the suite proves the recount logic, not the platform lock);
- spreadsheet scale (thousands of rows) and Apps Script execution limits.

## 4. Live deployment status

| Item | Status |
| --- | --- |
| Code pushed to script `16cocFfUHt669er3QYtkFR8fvP6i2O4pfuRr6qGSN2TWuNoDQ4YfsJmj4` | done |
| Version 13 created and deployed | done |
| Versioned deployment created (`…Q2_Jf`) | done |
| `/exec` served to an anonymous visitor | **fails**: Google returns an access-denied/consent page |
| `initializeDatabase()` executed against the workbook | **not run** |
| `setupInitialAdministrator()` executed | **not run** |
| Public registration against the real workbook | **not run** |

### Why it is blocked

The deployment executes as `pps_tdakademik@unisza.edu.my`. That account has never
granted the script its runtime scopes (Sheets, Drive, Gmail). Google therefore
refuses to serve the web app — anonymous requests are redirected to sign-in, and
signed-in non-owner accounts see an access-denied page — even though the
deployment configuration reports "anyone".

Granting those scopes requires an interactive Google consent screen for the
deploying account. It cannot be performed by `clasp` or by another account, and
this session has no browser session for that account.

### Exact steps to finish verification

1. Sign in to <https://script.google.com> as `pps_tdakademik@unisza.edu.my`.
2. Open the project and run `initializeDatabase()`, approving every permission
   prompt. Expected: a report listing created sheets and any warnings.
3. Set `BOOTSTRAP_ADMIN_EMAIL` (Script Properties), then run `setupInitialAdministrator()`.
4. Run `getDatabaseStatus()` and `sendTestEmail()`.
5. Open the `/exec` URL with your own UniSZA account.
6. Re-run the checklist in `DEPLOYMENT.md` §7.

Until step 2 completes, the portal intentionally shows "The system is being set
up" rather than an internal error.

## 5. Known gaps at release

- QR codes call `api.qrserver.com` when an administrator asks for one.
- In-app preview of private files is capped at 10 MB.
- No IP-based rate limiting (Apps Script does not expose the client IP).
- `ONGOING`/`COMPLETED` are derived, not written back; reports stay correct but
  the sheet keeps `PUBLISHED` for such events.
- External staff email-code sign-in is implemented but switched off by default
  and untested outside the harness.
