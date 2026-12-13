# Reminders domain

Collaborative planning of date-only and timed reminders in private and shared calendars.

## Language

**Reminder**:
A scheduled piece of work owned by one calendar. A reminder is either date-only (`DAY`)
or assigned an exact local date and time (`DATETIME`). Either kind may be scheduled on
any calendar day, including Sunday.
_Avoid_: copy, event
<!-- source: backend/app/models.py:136 -->

**Recurrence series**:
A group of reminders created together from one repeat request. Every occurrence has
the same non-null `series_id`, a stable zero-based `recurrence_index`, recurrence period,
total occurrence count, and inclusive recurrence end date. Use this term instead of
"copies" when an operation must address several related reminders.
_Avoid_: copies, duplicated reminders
<!-- source: backend/app/models.py:169 -->

**Future occurrences**:
The selected occurrence and every active occurrence with a greater index in the same
recurrence series. Earlier occurrences and already deleted occurrences are excluded.
_Avoid_: all occurrences, remaining after now
<!-- source: backend/app/api.py:521 -->

**Recurrence period**:
`DAILY` advances every calendar day, `WEEKDAYS` includes only Monday-Friday (a weekend
start advances to Monday), `WEEKLY` advances one calendar week, `BIWEEKLY` advances two calendar weeks, and `MONTHLY` keeps the day
of month where possible and otherwise clamps to the month's final day.
_Avoid_: schedule, repeat text
<!-- source: backend/app/services.py:105 -->

**Recurrence end date**:
The final calendar date on which an occurrence may be created. It is inclusive, applies
to the selected recurrence period, and is persisted on every occurrence. It must include
the period-adjusted first occurrence. The server derives the count (1–1000) from this date. The create API also accepts legacy
count-based repeats for compatibility, but the frontend sends end-date inputs only. A
request cannot provide both a count and end date. The alternate `weekly_count` input is
restricted to its default of 1.
_Avoid_: repeat count, until date, number of repetitions

**Timed reminder interval**:
A `DATETIME` reminder has an offset-aware start and a required end later than its start;
`DAY` reminders have no end. Timed edits supply both endpoints together. Recurrences
preserve the local wall-clock interval, and future edits shift each endpoint by the
selected occurrence's corresponding delta. Migration 0010 assigns an end one hour after
the start to existing timed reminders. The dialog requires both local date-time fields
and converts each endpoint to ISO before saving.
_Avoid_: event duration, end date, time range-only reminder

**Notebook tab**:
A named, ordered page inside one notebook. A notebook always contains at least one
tab and can contain at most twenty tabs. The tab contract requires unique UUID IDs,
contiguous zero-based positions, and titles of 1–100 characters. Migration 0011 backfills
one tab from each existing notebook’s content. Notebook endpoints return the ordered tab list;
legacy content-only updates remain supported by synchronizing the first tab, and tab updates
mirror the first tab's content to the legacy field.
_Avoid_: notebook page, section, separate notebook
