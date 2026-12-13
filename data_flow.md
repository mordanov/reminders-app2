# Data Flow - Reminders

> Where data originates, how it transforms, and where it ends up.

## Recurring reminder creation

**Contract transition:** `ReminderCreate` requires a period and exactly one of end date
or legacy count for repeats, and forbids recurrence fields for non-repeats. The legacy
`weekly_count` must always be 1. The API and demo reject end-date generation until
the generator and migration are implemented;
legacy count-based creation remains operational. End-date output and ORM persistence
are deferred to that follow-up.

**Source:** Reminder dialog -> `POST /api/reminders` with `ReminderCreate`.  
**Sink:** PostgreSQL `reminders` and `reminder_tags` rows plus the HTTP creation result and SSE event.  
**Transformations:**
1. Validate calendar access, tags, due shape, workday, repeat flag, period, and 2-100 occurrence count.
2. Generate one recurrence date or wall-clock time per index; monthly dates clamp to the last day and Sunday occurrences move to Monday.
3. Assign one series UUID, recurrence index, recurrence count, and period to every generated reminder.
4. Insert all rows and tags in one transaction and return the created occurrences.
5. A save-without-closing retains the first returned reminder and its version for later updates; successful dialog saves invalidate week, month, and search caches.

**Shape at each step:** frontend `ReminderDraft` and `ReminderCreatePayload`; API `ReminderCreate` (period and count or end date only when repeat is enabled); backend `Reminder` rows plus tag IDs; `ReminderCreateResult`. The transformations above describe the currently supported count-based implementation.
**Source:** `frontend/src/components/ReminderDialog.tsx:79`, `backend/app/api.py:414`.

## Edit or delete one reminder / future occurrences

**Source:** Reminder dialog or planner delete action -> `PATCH` or `DELETE /api/reminders/{id}` with `scope=single|future`.  
**Sink:** Updated or soft-deleted reminder rows, audit rows, HTTP response, and SSE event.  
**Transformations:**
1. Load the selected active reminder and verify calendar access and its optimistic version.
2. For `single`, target only that row. For `future`, query the same `series_id` with an equal or greater `recurrence_index`.
3. Update content, calendar, tags, completion, and shift dates/times by the selected reminder's delta, or soft-delete every target.
4. Increment versions, write audit entries, commit, publish an event, and invalidate week/month query caches in the browser (and search for dialog saves).

**Shape at each step:** frontend `Reminder` plus `ReminderSeriesScope`; API query `scope` and `ReminderUpdate`; backend `Reminder` rows and audit entries.  
**Source:** `frontend/src/App.tsx:226`, `frontend/src/components/ReminderDialog.tsx:91`, `backend/app/api.py:500`, `backend/app/api.py:615`.
