# State Machines - Reminders

> Entity lifecycles. What states exist, how transitions happen, and what guards them.

## Reminder occurrence

**States:** active, completed, soft-deleted  
**Initial:** active; creation and date edits accept all calendar days, including Sunday.

**Transitions:**
- active -> completed on `PATCH /api/reminders/{id}` with `completed=true`, guarded by calendar access and a matching version
- completed -> active on `PATCH /api/reminders/{id}` with `completed=false`, guarded by calendar access and a matching version
- active or completed -> soft-deleted on `DELETE /api/reminders/{id}`, guarded by calendar access and a matching version
- active or completed -> active or completed on edit, guarded by calendar access and version. Timed edits provide both local start and end values, the dialog rejects missing or unordered endpoints before submission, and the API validates end later than start for every affected occurrence; `scope=future` includes the selected and later series occurrences. The demo validates every target before applying any interval change.
- soft-deleted -> purged on retention scheduler execution after the configured retention period

**Source:** `backend/app/api.py:500`, `backend/app/api.py:615`, `backend/app/models.py:136`.

## Recurrence series

**States:** created, partially modified, partially deleted, fully deleted  
**Initial:** created; the frontend requires a recurrence period and inclusive end date,
while the create API also accepts legacy count-based requests for compatibility. Both
repeating and non-repeating reminders accept Sunday dates. End-date generation
accepts one to 1000 occurrences and rejects an end date before the first period-adjusted
occurrence.

**Transitions:**
- created -> partially modified on a `single` update or delete
- created or partially modified -> partially modified on a `future` update
- created or partially modified -> partially deleted on a `future` delete that leaves earlier occurrences
- any active state -> fully deleted when no active occurrences remain

**Source:** `backend/app/api.py:414`, `backend/app/api.py:500`, `backend/app/api.py:615`.

## Notebook edit

**States:** persisted at version N, persisted at version N+1
**Initial:** created with one default tab at version 1

**Transitions:**
- version N -> version N+1 on a valid notebook PATCH, guarded by matching the submitted
  version and, for tab replacement, 1–20 unique UUID IDs with contiguous zero-based positions;
  stale versions receive 409 and do not update notebook data
- a tab-list PATCH atomically replaces all tabs and mirrors the first tab's content into the legacy content field
- a content-only PATCH updates both legacy content and the first tab while preserving the other tabs
- the open editor selects one tab; arrow keys select and focus the adjacent tab with wraparound,
  Home and End select the first and last, adding selects the new tab, and deleting the selected
  tab selects its next neighbor or previous neighbor at the end; the last tab cannot be deleted
- local tab edits are debounced and saves are serialized; a successful save advances the
  persisted version without replacing newer local drafts, while a 409 preserves the draft and
  blocks further saves in that session; closing flushes queued edits and waits for successful
  saves, and a failed save leaves the editor open

**Source:** `backend/app/api.py:1195`, `backend/app/api.py:1225`.

## Reminder dialog save session

**States:** fresh create, editing a reminder, closed

**Initial:** fresh create or editing a supplied reminder
**Transitions:**
- fresh create -> editing a reminder on successful save-without-closing, retaining the first returned occurrence and version
- editing a reminder -> editing a reminder on successful save-without-closing, retaining the returned version; series updates prompt for single or future scope
- fresh create or editing a reminder -> closed on successful primary save or dismissal
- closed -> fresh create or editing a supplied reminder when reopened, clearing the locally retained reminder
- reopening or resetting the supplied reminder/date advances the dialog session token; earlier save responses cannot change the current edit target or close the new session, and earlier save errors cannot show an alert or notify the parent

**Source:** `frontend/src/components/ReminderDialog.tsx`.
