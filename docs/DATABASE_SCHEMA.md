# Database schema

One workbook, `SPREADSHEET_ID`, with the worksheets below. Column order in
`Config.gs` is only a default: reads and writes resolve columns by header name,
so an administrator may reorder columns safely. New columns are appended by the
migration, never inserted in the middle.

All identifiers are immutable strings (`EVT-…`, `REG-…`, `USR-…`). Spreadsheet
row numbers are never used as keys. Timestamps are ISO text in
`Asia/Kuala_Lumpur` (`YYYY-MM-DDTHH:mm:ss`) and date columns are stored as
`YYYY-MM-DD` text so Sheets cannot reinterpret them in another timezone.

## Events

| Column | Notes |
| --- | --- |
| EventID | immutable primary key |
| Slug | unique public URL segment, stable after publication |
| EventType | code from `MasterData/EVENT_TYPE` |
| Organizer, CoOrganizer | free text |
| CoordinatorName, CoordinatorEmail | person in charge |
| ContactEmail, ContactPhone | public contact |
| StartDate, EndDate | `YYYY-MM-DD`, multi-day supported |
| StartTime, EndTime | `HH:MM` 24-hour |
| TimeZone | defaults to `Asia/Kuala_Lumpur` |
| Mode | `PHYSICAL`, `ONLINE`, `HYBRID` |
| OnlineMeetingUrl | optional |
| MeetingUrlVisibility | `REGISTERED`, `PUBLIC`, `ADMIN` |
| Capacity | integer; ignored when unlimited |
| UnlimitedCapacity | boolean |
| RegistrationOpenAt, RegistrationClosedAt | optional ISO datetime |
| Eligibility | free text |
| RegistrationStatusOverride | `AUTO`, `OPEN`, `CLOSED` |
| LifecycleStatus | `DRAFT`, `PUBLISHED`, `CANCELLED`, `ARCHIVED` |
| PublishedAt, ArchivedAt | audit timestamps |
| CreatedBy, CreatedAt, UpdatedAt | |
| Version | incremented on every write |

## EventTranslations

One row per event per language (`en`, `my`). Canonical text lives here.

`TranslationID`, `EventID`, `Language`, `Title`, `Summary`, `Description`,
`Objectives`, `RegistrationInstructions`, `VenueName`, `VenueAddress`,
`MapsUrl`, `Itinerary`, `TargetGroups` (comma-separated codes), `UpdatedAt`.

The public projection falls back to the other language when a field is empty, so
a half-translated event still renders.

## EventSettings

One row per event: `EventID`, `DefaultLanguage`, `ShowPoster`,
`ShowParticipantNames`, `ShowRegistrationCount`, `ShowRemainingSeats`,
`ShowClosingDate`, `ShowMaterials`, `ConfirmEmailEnabled`, `AllowEmailCopy`,
`CalendarEnabled`, `WaitingListEnabled`, `AttendanceEnabled`,
`ConsentPublicNames`, `UpdatedAt`.

Visibility is enforced in `publicEvent_`, not in the browser: a disabled field is
absent from the API response.

## EventResources

`ResourceID`, `EventID`, `Title`, `TitleMY`, `ResourceType`
(`POSTER`, `BANNER`, `BOOKLET`, `SLIDES`, `DOCUMENT`, `LINK`), `DriveFileID`,
`ExternalUrl`, `MimeType`, `FileSize`, `Visibility` (`PUBLIC`, `REGISTERED`,
`ADMIN`), `DisplayOrder`, `UploadedBy`, `UploadedAt`, `Status`.

Accepted MIME types: JPEG, PNG, WebP, PDF, PPT, PPTX, DOCX, XLSX, HTML.
Maximum 25 MB per file. HTML is download-only.

## Registrations

| Column | Notes |
| --- | --- |
| RegistrationID | primary key |
| EventID | foreign key (not enforced by Sheets) |
| ReferenceNo | human reference, `GGN-YYMMDD-XXXXX` |
| FullName, Email, EmailNormalized | normalised email drives duplicate detection |
| Phone, Category, Faculty, MatricStaffNo, Remarks | core answers |
| PreferredLanguage | `en` / `my` |
| Status | `CONFIRMED`, `WAITLIST`, `CANCELLED` |
| IdempotencyKey | prevents double submission |
| ConfirmationTokenHash | SHA-256 of the link token; the token itself is never stored |
| TokenExpiresAt | 90 days |
| ConsentPublicName | participant agreed to public listing |
| EmailStatus | `PENDING`, `SENT`, `FAILED`, `QUOTA` |
| Source | `PUBLIC`, `ADMIN` |
| SubmittedAt, UpdatedAt, CreatedBy | |

## RegistrationFields

Per-event form definition: `FieldID`, `EventID`, `FieldKey`, `LabelEN`,
`LabelMY`, `FieldType` (`TEXT`, `TEXTAREA`, `EMAIL`, `PHONE`, `NUMBER`,
`SELECT`, `RADIO`, `CHECKBOX`, `DATE`), `Required`, `OptionsJSON`, `HelpEN`,
`HelpMY`, `PlaceholderEN`, `PlaceholderMY`, `DisplayOrder`, `Active`,
`UpdatedAt`.

The seven core fields (`fullName`, `email`, `phone`, `category`, `faculty`,
`matricStaffNo`, `remarks`) are created with every event. Their labels can be
edited; they cannot be deleted, only deactivated.

## RegistrationResponses

`ResponseID`, `RegistrationID`, `EventID`, `FieldID`, `FieldKey`, `Value` — one
row per custom answer.

## EventAssignments

`AssignmentID`, `EventID`, `UserID`, `AssignmentRole`, `AssignedBy`,
`AssignedAt`, `Status`. Coordinators and viewers see only assigned events;
removing an assignment sets `Status = REMOVED` rather than deleting history.

## Users

`UserID`, `FullName`, `Email` (identity, unique), `Role`, `Faculty`, `Phone`,
`Status` (`ACTIVE` / `INACTIVE`), `AuthMethod`, `LastLogin`, `CreatedBy`,
`CreatedAt`, `UpdatedAt`.

Accounts are deactivated, never deleted, so audit and registration attribution
survive.

## Roles / Permissions / RolePermissions

- `Roles`: `RoleKey`, `NameEN`, `NameMY`, `DescriptionEN`, `DescriptionMY`,
  `IsSystem`, `Status`, `UpdatedAt`.
- `Permissions`: `PermissionKey`, `Category`, `NameEN`, `NameMY`.
- `RolePermissions`: `RolePermissionID`, `RoleKey`, `PermissionKey`.

Default matrix:

| Capability | Super Admin | PPS Admin | Coordinator | Viewer |
| --- | :-: | :-: | :-: | :-: |
| dashboard.view | ✓ | ✓ | ✓ | ✓ |
| event.create | ✓ | ✓ | | |
| event.edit | ✓ | ✓ | ✓ (assigned) | |
| event.publish | ✓ | ✓ | | |
| event.archive | ✓ | ✓ | | |
| event.assign | ✓ | ✓ | | |
| field.manage | ✓ | ✓ | ✓ | |
| registration.view/edit/create/cancel/export | ✓ | ✓ | ✓ | view only |
| attendance.view/record | ✓ | ✓ | ✓ | view only |
| resource.view/manage | ✓ | ✓ | ✓ | view only |
| report.view/export | ✓ | ✓ | ✓ | view only |
| notification.send | ✓ | ✓ | ✓ | |
| user.manage / role.manage / settings.manage | ✓ | | | |
| audit.view | ✓ | ✓ | | |

`SUPER_ADMIN` must always retain `settings.manage` and `user.manage`; the server
rejects an attempt to remove them.

## Settings

`SettingKey`, `SettingValue`, `Description`, `UpdatedBy`, `UpdatedAt`.

Editable from the portal: application and organisation names, support contact,
website, default language, timezone (display only), default capacity and
visibility defaults, registration link base, Drive folder, brand colours.
Security-relevant switches stay in Script Properties and are shown read-only.

## MasterData

`MasterID`, `Category` (`EVENT_TYPE`, `PARTICIPANT_CATEGORY`, `FACULTY`,
`TARGET_GROUP`), `Code`, `LabelEN`, `LabelMY`, `SortOrder`, `Active`,
`UpdatedAt`. Items in use are deactivated rather than deleted.

## Attendance

`AttendanceID`, `RegistrationID`, `EventID`, `Status` (`PRESENT`, `ABSENT`,
`NOT_RECORDED`), `CheckInAt`, `RecordedBy`, `RecordedAt`, `Note`. One row per
registration; `PRESENT` stamps the check-in time.

## EmailLog

`LogID`, `Timestamp`, `EventID`, `RegistrationID`, `Template`, `Recipient`,
`Status`, `Error`, `Attempt`, `SentBy`. Recipients are stored because support
needs to answer "did this participant receive the email"; message bodies are not.

## AuditLog

`LogID`, `Timestamp`, `ActorID`, `ActorEmail`, `Action`, `EntityType`,
`EntityID`, `Detail`.

For participant-scoped entities (`REGISTRATION`, `ATTENDANCE`, `PARTICIPANT`)
the detail records only the **names** of changed fields. Answers, contact
details and tokens never reach the audit log.

## SchemaVersion

`Version`, `AppliedAt`, `AppliedBy`, `Notes`. `initializeDatabase()` records each
applied migration and is a no-op when the schema is current.

## Migration policy

`initializeDatabase()`:

1. copies the workbook (last five automatic backups are retained);
2. creates missing worksheets with canonical headers;
3. appends missing columns to the right of existing data;
4. freezes headers and sets text formatting for date columns;
5. reports unrelated worksheets and leaves them untouched;
6. seeds permissions, roles, lookup lists and settings only when missing.

It never deletes, renames or reorders anything a human created.
