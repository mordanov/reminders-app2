# Data Flow - Reminders

> Where data originates, how it transforms, and where it ends up.

## Notebook tabs

Migration 0011 adds non-null JSON tabs and backfills each existing notebook with one
UUID-identified tab containing its prior `content`; the migration leaves `content` intact.
The ORM stores tabs on the notebook row, and notebook list/create/update responses include
the ordered tab list. PATCH validates 1–20 tabs, unique UUID IDs, and contiguous
zero-based positions, replaces the full list, and mirrors tab 0 content into the legacy
`content` field in the same version-checked transaction. A legacy content-only PATCH also
updates tab 0 so both representations stay synchronized. Demo storage follows the same initialization,
UUID validation, replacement, compatibility, and version-increment rules; older demo records
are hydrated with one tab from their existing content. Migration 0011 must deploy in the same
release as the tab-aware ORM/API; a migration-only rollout is unsupported because legacy
content-only writes would leave the backfilled tab content stale.
The notebook dialog keeps the selected tab and ordered edits locally, debounces full-tab
updates for 800 ms, and serializes tab and title PATCHes against the latest acknowledged
notebook version. Successful responses update the notebook cache without replacing newer
local drafts. A 409 reports the error and invalidates the notebook query while preserving
local edits and blocking further writes in that editing session. Closing flushes pending edits
through the same versioned queue and waits for acknowledgment; failed saves keep the dialog
open. Unexpected unmount also initiates any pending debounced save.

## Timed interval contract rollout

Migration 0010 backfills `ends_at` on existing timed rows to one hour after `due_at`;
date-only rows remain null. The API requires both offset-aware endpoints on timed creates
and paired timed edits, normalizes them to UTC, and rejects non-positive intervals. Each
recurrence preserves the start-to-end local calendar-day offset and end wall-clock time;
DST gaps and invalid generated intervals are rejected before insertion. Future edits shift
both endpoints by their respective selected-occurrence UTC deltas and reject any invalid
result. The demo enforces the same timed endpoint pairing and ordering, validates all future
targets before mutation, and fills missing ends in stored demo data. The reminder dialog
requires both local datetime values for timed reminders, validates that the end follows
the start, converts both endpoints to ISO, and submits the pair for timed creates and
updates. DAY creates retain null time fields; DAY updates send only `due_date`. Week, day,
and month views display the 24-hour interval; day slots use the start, while weekly and
month lists sort timed reminders by start.

## Weekly planner

The week API and demo return reminders from Monday through Sunday, grouped by the
application time zone. The frontend filters the same inclusive range and presents seven
day columns; date-only reminders can be moved between them. The day-board update API
accepts one to seven columns and validates reminder IDs and versions.

## Recurring reminder creation

**Contract transition:** The frontend and demo send a period and inclusive end date for
repeats and omit recurrence fields for non-repeats. `ReminderCreate` also accepts legacy
count-based requests for compatibility; the legacy `weekly_count` must always be 1. The
demo derives occurrences through the inclusive end date and enforces the 1,000-row cap.

**Source:** Reminder dialog -> `POST /api/reminders` with `ReminderCreate`.  
**Sink:** PostgreSQL `reminders` and `reminder_tags` rows plus the HTTP creation result and SSE event.  
**Transformations:**
1. The dialog validates reminder dates, a period, and an end date on or after the start; Sunday dates are accepted for both repeating and non-repeating reminders. The API validates calendar access, tags, due shape, and recurrence bounds (including legacy 2–100 counts).
2. Generate 1–1000 recurrence dates or local wall-clock times; daily includes Sundays, weekly advances by seven days, weekdays skip weekends including the first occurrence, and monthly dates clamp to the last day. Timed recurrences preserve the supplied UTC instants for an unadjusted first occurrence; subsequent occurrences use the recurrence helper's wall-clock and overlap rules and reject DST gaps.
3. Assign one series UUID, recurrence index, derived count, end date, and period to every generated reminder. Legacy count series use the last occurrence date as their end date.
4. Insert all rows and tags in one transaction and return the created occurrences.
5. A save-without-closing retains the first returned reminder and its version for later updates; successful dialog saves invalidate week, month, and search caches.

Migration 0009 backfills the end date from the latest active occurrence, or the latest
deleted occurrence if none remain active; timed occurrences use `APP_TIMEZONE`. Its
downgrade first rejects recurrence counts outside 2–100 without changing the schema;
after incompatible reminders are resolved, it removes end-date metadata and restores the
original 2–100 constraint.

**Shape at each step:** frontend `ReminderDraft` and `ReminderCreatePayload` (repeat requests require a period and end date, with no count input); API `ReminderCreate` (period and end date or compatible legacy count only when repeat is enabled); backend `Reminder` rows plus tag IDs; `ReminderCreateResult` with derived count and persisted end date.
**Source:** `frontend/src/components/ReminderDialog.tsx:79`, `backend/app/api.py:414`.

## Edit or delete one reminder / future occurrences

**Source:** Reminder dialog or planner delete action -> `PATCH` or `DELETE /api/reminders/{id}` with `scope=single|future`.  
**Sink:** Updated or soft-deleted reminder rows, audit rows, HTTP response, and SSE event.  
**Transformations:**
1. Load the selected active reminder and verify calendar access and its optimistic version.
2. For `single`, target only that row. For `future`, query the same `series_id` with an equal or greater `recurrence_index`.
3. Update content, calendar, tags, completion, and shift dates and timed interval endpoints by the selected reminder's corresponding deltas, or soft-delete every target.
4. Increment versions, write audit entries, commit, publish an event, and invalidate week/month query caches in the browser (and search for dialog saves).

**Shape at each step:** frontend `Reminder` plus `ReminderSeriesScope`; API query `scope` and `ReminderUpdate`; backend `Reminder` rows and audit entries.  
**Source:** `frontend/src/App.tsx:226`, `frontend/src/components/ReminderDialog.tsx:91`, `backend/app/api.py:500`, `backend/app/api.py:615`.
