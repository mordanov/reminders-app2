# Timed Reminders and Seven-Day Week Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add required reminder end time, display and sort intervals, show calendar names vertically, and include Sunday in the weekly view.

**Architecture:** Add `ends_at` to existing timed reminder rows, preserve `due_at` as start, and expand the current planner from six to seven date columns.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, React, TypeScript, Vitest, pytest.

---

### Task 1: Add timed interval contracts and migration

**Files:**
- Modify: `frontend/src/types.ts`
- Modify: `backend/app/schemas.py`
- Modify: `backend/app/models.py`
- Create: `backend/alembic/versions/20261213_0010_reminder_ends_at.py`

- [ ] **Step 1: Add `ends_at` to contracts**

```ts
ends_at: string | null;
```

Add the field to `Reminder`, `ReminderDraft`, `ReminderCreate`, `ReminderUpdate`,
and `ReminderOut`.

- [ ] **Step 2: Define interval validation**

For create:

```py
if self.kind == ReminderKind.DAY and self.ends_at is not None:
    raise ValueError("DAY reminders forbid ends_at")
if self.kind == ReminderKind.DATETIME and (
    self.ends_at is None or self.ends_at <= self.due_at
):
    raise ValueError("DATETIME reminders require end after start")
```

For update, reject a payload where exactly one of `due_at`/`ends_at` is provided.

- [ ] **Step 3: Add migration 0010**

Add `ends_at timestamptz`, backfill each existing `DATETIME` row with
`due_at + interval '1 hour'`, and add a check requiring `ends_at > due_at` for
timed rows while `DAY` rows remain null.

- [ ] **Step 4: Verify schema compilation**

Run: `cd backend && python -m compileall -q app`
Expected: exit 0.

### Task 2: Test API interval behavior

**Files:**
- Modify: `backend/tests/test_api.py`

- [ ] **Step 1: Add failing creation and update tests**

```py
calendar = await create_calendar(client, alice_headers, "Timed")
missing_end = await client.post(
    "/api/reminders",
    headers=alice_headers,
    json={
        "calendar_id": calendar["id"],
        "kind": "DATETIME",
        "text": "missing end",
        "due_at": "2026-08-25T10:00:00+02:00",
    },
)
assert missing_end.status_code == 422

created = await client.post(
    "/api/reminders",
    headers=alice_headers,
    json={
        "calendar_id": calendar["id"],
        "kind": "DATETIME",
        "text": "valid interval",
        "due_at": "2026-08-25T10:00:00+02:00",
        "ends_at": "2026-08-25T11:00:00+02:00",
    },
)
assert created.status_code == 201
assert created.json()["items"][0]["ends_at"].endswith("Z")

item = created.json()["items"][0]
invalid = await client.patch(
    f"/api/reminders/{item['id']}",
    headers=alice_headers,
    json={
        "version": item["version"],
        "due_at": "2026-08-25T12:00:00+02:00",
        "ends_at": "2026-08-25T11:00:00+02:00",
    },
)
assert invalid.status_code == 422
```

- [ ] **Step 2: Test future-series shift**

For a weekly series, patch the selected start/end and assert both values shift by
the same delta for every future occurrence.

- [ ] **Step 3: Run targeted test**

Run: `cd backend && pytest tests/test_api.py -k datetime -q`
Expected: FAIL before implementation.

### Task 3: Implement interval persistence and shifting

**Files:**
- Modify: `backend/app/api.py`
- Modify: `frontend/src/api/demo.ts`

- [ ] **Step 1: Normalize and persist `ends_at`**

Use the same timezone normalizer as `due_at`. On create, persist the normalized end
for every recurrence occurrence. On update with `scope=future`, calculate the
`endDelta` from the selected item and shift future `ends_at` values alongside start.

- [ ] **Step 2: Update demo API**

Add `ends_at`, recurrence generation, and future interval shifting using ISO UTC.

- [ ] **Step 3: Run backend tests**

Run: `cd backend && pytest tests/test_api.py -k datetime -q`
Expected: PASS.

### Task 4: Expand the week to seven days

**Files:**
- Modify: `frontend/src/lib/date.ts`
- Modify: `frontend/src/lib/date.test.ts`
- Modify: `frontend/src/lib/planner.ts`
- Modify: `frontend/src/components/WeekPlanner.test.tsx`
- Modify: `backend/app/api.py`
- Modify: `backend/app/services.py`
- Modify: `frontend/src/api/demo.ts`

- [ ] **Step 1: Write failing seven-day tests**

```ts
expect(visibleDays("2026-08-24")).toHaveLength(7);
expect(toDateKey(visibleDays("2026-08-24")[6])).toBe("2026-08-30");
expect(buildWeekColumns("2026-08-24", reminders)).toHaveLength(7);
expect(screen.getAllByRole("article")).toHaveLength(7);
```

- [ ] **Step 2: Remove Sunday rejection**

Change `visibleDays` from 6 to 7, `filterWeekReminders` end offset from 5 to 6,
keyboard movement upper bound from 5 to 6, backend week end offset from 5 to 6,
and `validate_workday` to accept every calendar date.

- [ ] **Step 3: Run tests**

Run:

```bash
cd frontend && npm test -- --run src/lib/date.test.ts src/components/WeekPlanner.test.tsx
cd backend && pytest tests/test_api.py -q
```

Expected: PASS.

### Task 5: Add end-time form fields and display

**Files:**
- Modify: `frontend/src/components/ReminderDialog.tsx`
- Modify: `frontend/src/components/ReminderDialog.test.tsx`
- Modify: `frontend/src/components/WeekPlanner.tsx`
- Modify: `frontend/src/components/DayView.tsx`
- Modify: `frontend/src/components/MonthView.tsx`
- Modify: `frontend/src/styles.css`
- Modify: `frontend/src/i18n.ts`

- [x] **Step 1: Add failing form validation test**

Assert no API call when `ends_at <= due_at`, and assert both ISO start/end are sent
when valid.

- [x] **Step 2: Render start/end controls**

For timed reminders use `datetime-local` fields named `dateTimeStart` and
`dateTimeEnd`; convert both through `zonedDateTimeToIso`.

- [x] **Step 3: Render and sort intervals**

Sort timed cards by `due_at`. Render `formatTime(due_at)–formatTime(ends_at)` in
weekly, day, and month views.

- [x] **Step 4: Add vertical calendar strip**

Add inside each weekly card:

```tsx
<span
  className="task-calendar-rail"
  title={calendar.name}
  style={{ backgroundColor: calendar.color, color: calendar.text_color }}
>
  <span>{calendar.name}</span>
</span>
```

Style the rail with a fixed narrow width, `writing-mode: vertical-rl`, text
overflow, and reserve padding on the card body.

- [x] **Step 5: Run full checks**

Run:

```bash
cd frontend
npm test -- --run
npm run typecheck
npm run lint
cd ../backend
pytest -q
```

Expected: all pass.

- [x] **Step 6: Commit**

Run:

```bash
git add backend frontend
git commit -m "feat: show timed intervals in seven-day week"
```

