# Security model

## Deployment posture

| Setting | Value | Why |
| --- | --- | --- |
| Execute as | the PPS owner account | The workbook and private Drive files stay unshared; anonymous participants never receive database access |
| Who has access | anyone | Public registration for people without a Google account |
| Workbook sharing | restricted to PPS | The application is the only door |
| Drive materials | private unless explicitly public | Restricted files are streamed through the app |

Owner execution has one important consequence: Apps Script discloses the
viewer's email through `Session.getActiveUser().getEmail()` **only for accounts
inside the owner's Workspace domain**. Everyone else arrives as an empty string.
This module treats an empty identity as unauthenticated, never as the owner.

## Identity and authorisation

```
Session.getActiveUser().getEmail()
   │
   ├─ empty ───────────────► anonymous: public registration surface only
   │                          (or an emailed one-time code if EXTERNAL_STAFF_SIGNIN=true)
   │
   ├─ owner account ───────► refused (OWNER_VIEWER_EMAIL guard)
   │
   └─ domain account ──────► Users sheet lookup
                                ├─ missing / inactive / unknown role → deny
                                └─ ACTIVE → session with capabilities
```

- The browser never supplies an email, role or event scope that is trusted.
  Query parameters are used for routing only.
- `Permissions.gs` is pure and deny-by-default. Every privileged handler calls
  `requireCapability_` or a scoped variant before touching data.
- Coordinators and viewers are restricted to events in `EventAssignments`, both
  for reading and for every per-event capability.
- The last active Super Administrator cannot be demoted or deactivated, and the
  Super Administrator role cannot lose `settings.manage` or `user.manage`.

### Owner guard

If `OWNER_VIEWER_EMAIL` is set, that account is refused as a viewer. This turns a
misconfigured deployment — one that fails to disclose the viewer — into a
visible error instead of silent owner-level access. Set it to the account that
runs the deployment.

### External staff sign-in

Disabled by default. When `EXTERNAL_STAFF_SIGNIN=true`, a registered account
outside the domain can request a six-digit code:

- codes are hashed with a per-installation salt, single use, valid 10 minutes,
  five attempts, five requests per address per hour;
- a successful verification mints a 256-bit bearer token stored only as a
  SHA-256 hash, valid 8 hours;
- the token carries no role — the Users sheet is re-read on every request, so
  deactivation takes effect immediately;
- responses do not reveal whether an address is registered.

## Confirmation links

- 256-bit random token, base62/hex safe.
- Only `SHA-256(token + salt)` is stored (`ConfirmationTokenHash`).
- Links expire after 90 days; cancellation clears the hash immediately.
- The token authorises **one** registration: its own details, its own `.ics`,
  and materials whose visibility is `REGISTERED` for that same event.
- "Email me a copy" sends only to the address already on the registration and is
  limited to three sends per hour per registration.

## Registration integrity

| Risk | Control |
| --- | --- |
| Overbooking | confirmed seats recounted inside `LockService` before insert |
| Double submission | idempotency key returns the committed record |
| Duplicate person | normalised email + event, cancelled records may be revived |
| Closed window | server-side check of opening/closing time, event end and admin override |
| Waiting-list inflation | `WAITLIST` rows never count as confirmed |
| Spam | honeypot field, per-email rate limit, input validation, required consent |
| Lost registration on mail failure | registration committed before email; failures logged as `FAILED` or `QUOTA` |
| Manual over-capacity entry | manual registrations and restorations re-check capacity |

## Data handling

- **Formula injection:** any string starting with `=`, `+`, `@`, tab or carriage
  return is prefixed with an apostrophe on write and again on CSV export.
- **XSS:** server responses are data, not HTML. The UI escapes every value with
  `U.esc`, and template variables that reach HTML are escaped in `Code.js`.
- **HTML uploads:** accepted only as a download. They are never rendered inside
  the portal or the public page.
- **Audit privacy:** participant answers, emails and phone numbers are not
  copied into the audit log; only changed field names are recorded.
- **Tokens and secrets:** never written to sheets or logs. Spreadsheet and Drive
  identifiers live in Script Properties.
- **Least scope:** `spreadsheets`, `drive`, `script.send_mail`,
  `userinfo.email`. No Contacts, Calendar or Gmail full-access scope is used.

## Materials

| Visibility | Storage | Delivery |
| --- | --- | --- |
| PUBLIC | Drive link-sharing viewer grant | Drive URL on the event page |
| REGISTERED | private | `publicResource` with a valid confirmation token for that event |
| ADMIN | private | `apiResourcePayload` with `resource.view` |

Public link sharing is an explicit action by an administrator. If Workspace
policy blocks it, the upload succeeds but the response says the poster will not
appear publicly, and the administrator is told to contact the Drive
administrator — the file is never silently exposed another way.

## Known limitations

These are properties of the platform, documented rather than hidden:

1. **No per-participant Google identity for anonymous visitors.** Access to
   restricted material relies on the opaque confirmation token, not on Google
   sign-in.
2. **No request IP.** Apps Script does not expose the client IP, so rate limits
   are keyed by email and by `CacheService` counters, not by network origin. A
   determined attacker rotating addresses is bounded by Apps Script quotas, not
   by an IP firewall.
3. **Drive link sharing is all-or-nothing.** A public poster is public to anyone
   with the URL. Do not mark a document public unless it may be distributed.
4. **In-app previews are capped at 10 MB** because the file travels through
   `google.script.run` as base64.
5. **QR codes use `api.qrserver.com`** and only when an administrator clicks the
   button. The URL sent is the public event link, never participant data.
6. **Email deliverability** depends on Gmail/Workspace policy. Mail is sent from
   the deployment owner; `Reply-To` is set to the event contact.
7. **Public participant names** are always masked (first name plus initials) and
   only shown when the participant consented and the event setting allows it.
8. **No database-level row permissions.** Confidentiality is enforced by the API
   layer; anyone with edit access to the spreadsheet can read everything. Keep
   the workbook restricted to PPS.
