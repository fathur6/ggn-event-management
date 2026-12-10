# Deployment

## 1. Prerequisites

- Access to the Apps Script project, the workbook and (for materials) the Drive
  folder, all under an account that can authorise the script.
- `clasp` 3.x and Node 18+.
- The Apps Script API enabled for the deploying account:
  <https://script.google.com/home/usersettings>.

```bash
clasp login
clasp show-authorized-user
```

The repository ships a `.clasp.json` that targets the existing project:

```json
{
  "scriptId": "16cocFfUHt669er3QYtkFR8fvP6i2O4pfuRr6qGSN2TWuNoDQ4YfsJmj4",
  "rootDir": "gas"
}
```

The script id is an identifier, not a secret. Never commit credentials,
`.clasprc.json`, or the workbook id.

## 2. Script Properties

Set these in **Project Settings → Script Properties**:

| Property | Required | Purpose |
| --- | --- | --- |
| `SPREADSHEET_ID` | yes | the workbook id from its URL (`/spreadsheets/d/<ID>/edit`); never commit it |
| `DRIVE_FOLDER_ID` | recommended | default folder for event materials (may also be set in Settings → General by pasting the folder link) |
| `SYSTEM_DEFAULT_LANG` | optional | `en` (default) or `my` |
| `SUPPORT_EMAIL` | optional | reply-to and footer address |
| `OWNER_VIEWER_EMAIL` | recommended | deployment owner account refused as a viewer |
| `BOOTSTRAP_ADMIN_EMAIL` | first run only | address appointed by `setupInitialAdministrator()` when the editor cannot pass arguments |
| `EXTERNAL_STAFF_SIGNIN` | optional | `true` enables emailed codes for staff outside the domain |
| `TOKEN_SALT` | automatic | created on first token use; do not clear casually |

`SPREADSHEET_ID` has no source-code fallback: a deployment without it fails with
a configuration error rather than silently writing to the wrong workbook.

## 3. Upload and initialise

```bash
node build/build.mjs          # regenerate the inlined logo
node tests/check-syntax.mjs
node tests/run.mjs
clasp push
```

In the Apps Script editor run, in order:

1. `initializeDatabase()` — creates missing worksheets, appends missing columns,
   seeds roles, permissions, lookup lists and settings, and copies the workbook
   first (the five newest automatic backups are kept).
2. `setupInitialAdministrator()` — appoints the first Super Administrator. The
   Apps Script **Run** button cannot pass arguments, so set
   `BOOTSTRAP_ADMIN_EMAIL` to the administrator's address first (or call
   `setupInitialAdministrator('name@unisza.edu.my')` from another script). It
   refuses to run once an active Super Administrator exists, and it warns if the
   chosen address equals `OWNER_VIEWER_EMAIL`.
3. `getDatabaseStatus()` — read-only confirmation of sheets, schema version and
   active administrators.
4. `sendTestEmail()` — proves the mail scope is authorised.
5. `setupResourceFolder()` — optional; creates a Drive folder and stores its id.

Run these from the account that will own the deployment, not from a shared
account that will not open the web app.

## 4. Publish the web app

**Deploy → New deployment → Web app**

| Field | Value |
| --- | --- |
| Execute as | **Me** (the owner) |
| Who has access | **Anyone** |

"Why anyone?" Participants must register without a Google account, and the
owner-execution model keeps the workbook private. Administrative routes still
require a verified Workspace identity registered in the Users sheet.

The first anonymous request may prompt the owner to authorise the requested
scopes. Approve it once; afterwards participants are served without consent
screens. If the app keeps asking for authorisation after a scope change, run
`ScriptApp.invalidateAuth()` from a temporary editor function and re-publish.

Use the `/exec` URL:

```
https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
```

Workspace deployments often resolve to
`https://script.google.com/a/macros/unisza.edu.my/s/<DEPLOYMENT_ID>/exec`.
Both work; the `/a/unisza.edu.my/` form makes the Workspace identity more
reliable in some browsers.

## 5. Updating an existing deployment

To keep the current URL, update the existing deployment instead of creating a
new one:

```bash
clasp push
clasp create-version "GGN Events <version>"
clasp list-deployments          # find the deployment id and current version
clasp update-deployment <DEPLOYMENT_ID> --versionNumber <VERSION>
```

`clasp push` and `clasp create-version` do not change the live URL; only the
deployment update does. Record the deployment id and version you published.

## 6. Environment separation

| Environment | Apps Script project | Workbook | Purpose |
| --- | --- | --- | --- |
| DEV | developer copy | test workbook | schema work, destructive tests |
| UAT | staging deployment | UAT workbook | acceptance testing with sample events |
| PROD | the project in section 1 | the official workbook | live programme management |

Never run destructive tests against PROD. A registration created in testing
must be cancelled and, if needed, removed from the UAT workbook — not the live
one.

## 7. Verification checklist

After publishing, walk through this list with a real UniSZA account:

- [ ] `/exec` shows the portal, not "You need access".
- [ ] A second administrator account sees the portal; a non-registered UniSZA
      account gets the access screen with a reason.
- [ ] Create a draft event, preview it, publish it.
- [ ] Open the public link in a private window, register with an external email.
- [ ] Register again with the same email → duplicate message.
- [ ] Register for a one-seat event from two browsers → second is refused or
      wait-listed.
- [ ] Confirmation page shows the reference, calendar and email copy buttons.
- [ ] `/exec?page=confirmation&token=…` works from another device and refuses a
      tampered token.
- [ ] Participant appears in the participant register; CSV export opens cleanly.
- [ ] Upload a public poster and a registered-only slide deck; confirm the deck
      is not readable without a confirmation token.
- [ ] Confirmation email arrives and reflects the participant's language.
- [ ] Language toggle switches the whole surface, including validation messages.
- [ ] Archive an event; the public link stops working; restore it.
- [ ] Audit log shows the actions above.

## 8. Operations

| Task | How |
| --- | --- |
| Health check | run `getDatabaseStatus()` in the editor |
| Backup | `initializeDatabase()` copies before migrating; Drive also keeps version history |
| Mail quota | Settings → Deployment, or `MailApp.getRemainingDailyQuota()` |
| Add an administrator | portal → Users & roles → Add user |
| Grant a coordinator one event | Users & roles → Add user (role Coordinator) → assign on the event |
| Disable an account | Users & roles → Deactivate |
| Rotate confirmation tokens | resend the confirmation; a new token is issued |
| Emergency access stop | set the account to INACTIVE, or `EXTERNAL_STAFF_SIGNIN=false` |

## 9. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| "You need access" from Google | The deployment access is not "anyone", or the owner has not authorised the scopes | Check deployment settings; open the editor once and approve |
| Access screen: identity unavailable | Anonymous viewer, or Workspace hides the active email | Open the `/a/macros/unisza.edu.my/` URL signed in with the staff account |
| Access screen: not registered | Account missing from Users | Add it in the portal or `setupInitialAdministrator` |
| Access screen: owner account | Browser is signed in as the deployment owner | Use your own account, or change `OWNER_VIEWER_EMAIL` |
| Configuration error | `SPREADSHEET_ID` missing | Set the property |
| Upload fails: no Drive folder | `DRIVE_FOLDER_ID` unset | Run `setupResourceFolder()` or set the property |
| Poster uploaded but not public | Workspace blocks link sharing | Ask the Drive administrator; the file remains private otherwise |
| Email shows QUOTA | Daily MailApp quota exhausted | Registration is safe; resend later from Participants |
| Slow dashboard | Large sheets | Archive completed events; keep filters narrow |

## 10. Rollback

Apps Script keeps version history. To return to a previous version:

```bash
clasp list-versions
clasp update-deployment <DEPLOYMENT_ID> --versionNumber <PREVIOUS_VERSION>
```

Data migrations are additive only, so an older code version continues to work
against a newer schema; new columns are simply ignored.

## 11. What this document does not claim

A deployment is only "verified" when the checklist in section 7 has actually
been executed against the live URL with a real account. Pushing code and creating
a version is not the same as verifying the published application.
