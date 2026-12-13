# Planner Enhancements Design

## Goal

Make reminder recurrence end-date driven, make the full Monday-Sunday week usable,
add explicit timed reminder intervals and recurring-series-safe incremental saving,
and support multiple named pages inside each notebook.

## Confirmed choices

- Work starts with the reminder form failure and save behavior, followed by
  recurrence, the weekly view, and notebook tabs.
- A floppy-disk button is a standalone action at the left of the dialog footer. It
  saves to the server without closing the dialog.
- The primary `Create`/`Save` action saves and closes.
- A recurrence end date is inclusive.
- Timed reminders require both start and end.
- Sunday is shown and accepts reminders.
- Weekly reminder cards use a narrow vertical calendar-name strip on the right.
- Notebook tabs are horizontal, named, ordered, and stored as part of the notebook.
- A notebook supports at most 20 tabs; one recurrence series supports at most 1000
  generated reminders.

## Architecture

### Reminder form

The reminder dialog creates a normalized `ReminderCreate` payload. Recurrence fields
are included only when repeat is enabled; this fixes the current non-repeat POST
failure, where the frontend sends `recurrence_period="DAILY"` and
`recurrence_count=2` with `repeat=false`.

Saving without closing uses the same validation and mutation path as saving and
closing. On successful create, the dialog receives the first returned reminder,
changes to edit mode, and stores that reminder's current version. Later floppy-disk
saves patch that reminder. When the original create produced a recurrence series,
the selected first occurrence becomes the edit target; updating future occurrences
continues to use the existing single/future confirmation.

Errors include backend detail when available. Version conflicts continue through the
existing conflict path and invalidate affected queries rather than silently
overwriting server state.

### Recurrence

The persistence model remains materialized: every occurrence is a `Reminder` row.
This preserves existing week and month queries and avoids generating occurrences
during reads.

`ReminderDraft` replaces `recurrence_count` in the UI with
`recurrence_end_date`. The backend receives this end date for repeated reminders and
derives occurrences in one transaction. `recurrence_count` remains stored on each
row as derived compatibility metadata.

Supported periods are:

- `DAILY`: every calendar day
- `WEEKDAYS`: Monday through Friday
- `WEEKLY`: the same weekday one week later
- `BIWEEKLY`: the same weekday two weeks later
- `MONTHLY`: the same day where possible, otherwise the final day of the month

Generated dates and times must be at or before the inclusive end date. The backend
rejects an end before the first occurrence, invalid date shapes, and a series that
would contain more than 1000 occurrences. Sunday is valid for creation and display.

Existing recurrence rows are migrated by assigning the latest active occurrence
date in each series to the new `recurrence_end_date`. If a series has no active
occurrence, the latest soft-deleted date is used.

### Timed reminders and week view

`Reminder` gains `ends_at` for `DATETIME` reminders. `due_at` remains the start.
The form requires both local values and rejects an end not later than the start.
Existing timed reminders are backfilled with `ends_at = due_at + 1 hour`.

Week data spans seven days, Monday through Sunday. Backend response `end` and all
frontend filters, columns, keyboard movement bounds, and planner tests use a
seven-day range. Sunday passes reminder date validation.

Within each day, `DAY` reminders retain explicit `day_order`. `DATETIME` reminders
are sorted ascending by `due_at`. Weekly cards display the compact interval
`HH:mm-HH:mm` and use a slim right strip for the calendar name with vertical text,
contrast-aware color, and an ellipsis for names that cannot fit. Timed reminders are
not drag-reordered.

### Notebook tabs

`Notebook` gains a JSON `tabs` field containing:

```ts
type NotebookTab = {
  id: string;
  title: string;
  content: string;
  position: number;
};
```

The existing notebook version remains the concurrency token. There is no separate
tab entity or endpoint. The backend guarantees at least one tab, no more than 20,
unique IDs, valid title limits, and contiguous ordered positions.

Migration backfills one tab named `Page 1` (`Страница 1` in Russian UI) from the
existing `content`. Legacy `content` may remain during rollout as a compatibility
mirror of the first tab, but the UI reads and writes `tabs`.

The notebook dialog has a horizontal tab row below its header: selectable tabs,
rename action, delete action, and a `+` action. The final tab cannot be deleted.
Changing tabs or editing a tab uses the existing 800 ms debounced save. A save sends
the complete ordered tab array with the current notebook version. A 409 conflict
refreshes the authoritative notebook and reports the conflict; it never silently
replaces newer content.

## Data flow

1. Reminder dialog validates local fields and normalizes the create/update payload.
2. The API validates access, dates, tag IDs, end/start shape, and recurrence limits.
3. The API generates all recurrence rows and tags in one transaction or fails the
   entire create.
4. Query caches are invalidated after save and close, and update after save without
   close while the dialog remains open.
5. Notebook edits update one tab in local state, serialize ordered tabs, and patch
   the whole notebook with the optimistic version.

## Error handling

- Invalid recurrence end, over-limit series, invalid Sunday/date shape, or end before
  start return 422 with actionable detail.
- Backend duplicate warnings remain non-blocking after the existing explicit
  confirmation.
- Stale reminder or notebook versions return 409 and invalidate/refetch affected
  cache data.
- Notebook title and tab operations cannot produce an empty notebook or fewer than
  one tab.

## Testing

### Backend

- Backend rejects recurrence fields when repeat is false; frontend omits those fields
  for a non-repeat create.
- Daily, weekday, weekly, biweekly, and monthly recurrence stop at an inclusive end.
- Monthly clamp and DST wall-clock behavior remain correct.
- Series larger than 1000 is rejected atomically.
- Sunday reminders are accepted; timed end is required and ordered correctly.
- Existing recurrence and notebook content migrate correctly.
- Notebook tab shape, limits, order, and last-tab deletion are enforced.

### Frontend

- Create failure regression: a normal non-repeat reminder submits no recurrence
  fields and succeeds.
- Floppy disk creates once, leaves the form open, and later updates the same reminder.
- Primary action closes after success.
- Recurrence form uses end date and weekly period.
- Seven day columns include Sunday.
- Timed cards show start/end and sort by start; DAY ordering remains unchanged.
- Calendar strip is present and accessible without replacing text color semantics.
- Notebook tab add, switch, rename, reorder, delete, debounce save, and 409 handling.

## Acceptance criteria

- A non-repeating reminder can be created without an error in production.
- A repeated reminder can be created through an inclusive end date for all five
  periods and never creates more than 1000 rows.
- Timed reminders always contain and display start and end.
- The weekly page displays Monday through Sunday and uses start-time ordering.
- A calendar name appears vertically in a right strip of each weekly card.
- Floppy-disk save persists without closing and does not duplicate creation.
- A notebook can persist 1-20 named tabs and their order; deleting the last tab is
  impossible.
- Existing reminders, recurrences, and notebook content remain visible after
  migration.
