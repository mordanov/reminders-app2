# Recurrence End Date Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace user-entered recurrence count with an inclusive end date and add weekly recurrence.

**Architecture:** Keep materialized reminder occurrences, derive count on the server, persist the series end for UI/compatibility, and cap generation at 1000 rows.

**Tech Stack:** FastAPI, Pydantic, SQLAlchemy, Alembic, React, Vitest, pytest.

---

### Task 1: Define API and frontend contracts

**Files:**
- Modify: `frontend/src/types.ts`
- Modify: `backend/app/schemas.py`
- Modify: `backend/app/models.py`

- [ ] **Step 1: Change `ReminderDraft`**

```ts
recurrence_end_date: string | null;
```

Keep output `recurrence_count` and add `recurrence_end_date: string | null` to
`Reminder`.

- [ ] **Step 2: Change `ReminderCreate`**

```py
recurrence_end_date: date | None = None
```

Validate:

```py
if self.repeat and (self.recurrence_period is None or self.recurrence_end_date is None):
    raise ValueError("repeated reminders require a period and end date")
if not self.repeat and self.recurrence_end_date is not None:
    raise ValueError("recurrence end date requires repeat=true")
```

- [ ] **Step 3: Add `recurrence_end_date` to `Reminder`**

```py
recurrence_end_date: Mapped[date | None] = mapped_column(Date)
```

- [ ] **Step 4: Run compile/type checks without implementation**

Run:

```bash
cd backend && python -m compileall -q app
cd frontend && npm run typecheck
```

Expected: commands expose all call sites that still send `recurrence_count` as input.

### Task 2: Add recurrence generation tests first

**Files:**
- Modify: `backend/tests/test_api.py`

- [ ] **Step 1: Add a parameterized inclusive end-date test**

```py
@pytest.mark.parametrize(
    ("period", "base", "end", "expected"),
    [
        ("DAILY", "2026-08-24", "2026-08-26", ["2026-08-24", "2026-08-25", "2026-08-26"]),
        ("WEEKDAYS", "2026-08-28", "2026-09-01", ["2026-08-28", "2026-08-31", "2026-09-01"]),
        ("WEEKLY", "2026-08-24", "2026-09-07", ["2026-08-24", "2026-08-31", "2026-09-07"]),
        ("BIWEEKLY", "2026-08-24", "2026-09-21", ["2026-08-24", "2026-09-07", "2026-09-21"]),
        ("MONTHLY", "2026-08-31", "2026-11-01", ["2026-08-31", "2026-09-30", "2026-10-31"]),
    ],
)
async def test_recurrence_uses_inclusive_end_date(
    client, alice_headers, period, base, end, expected
):
    calendar = await create_calendar(client, alice_headers, f"Repeat {period}")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": f"{period} task",
            "due_date": base,
            "repeat": True,
            "recurrence_period": period,
            "recurrence_end_date": end,
        },
    )
    assert response.status_code == 201, response.text
    assert [item["due_date"] for item in response.json()["items"]] == expected
```

- [ ] **Step 2: Add cap and invalid-end tests**

```py
calendar = await create_calendar(client, alice_headers, "Invalid repeat")
base_payload = {
    "calendar_id": calendar["id"],
    "kind": "DAY",
    "text": "invalid repeat",
    "due_date": "2026-08-24",
    "repeat": True,
    "recurrence_period": "DAILY",
}
end_before_start = await client.post(
    "/api/reminders",
    headers=alice_headers,
    json={**base_payload, "recurrence_end_date": "2026-08-23"},
)
over_limit = await client.post(
    "/api/reminders",
    headers=alice_headers,
    json={**base_payload, "recurrence_end_date": "2031-08-24"},
)
assert end_before_start.status_code == 422
assert over_limit.status_code == 422
```

- [ ] **Step 3: Run targeted tests**

Run: `cd backend && pytest tests/test_api.py -k recurrence -q`
Expected: FAIL because schema lacks end-date behavior.

### Task 3: Implement bounded recurrence generation

**Files:**
- Modify: `backend/app/services.py`
- Modify: `backend/app/api.py`
- Create: `backend/alembic/versions/20261213_0009_recurrence_end_date.py`

- [ ] **Step 1: Add a generator in `services.py`**

```py
MAX_RECURRENCE_OCCURRENCES = 1000

def recurrence_dates_through(
    start: date,
    period: RecurrencePeriod,
    end: date,
) -> list[date]:
    if end < start:
        raise HTTPException(422, "recurrence end must not precede due date")
    dates: list[date] = []
    index = 0
    while True:
        candidate = recurrence_due_date(start, period, index)
        if candidate > end:
            return dates
        dates.append(candidate)
        if len(dates) > MAX_RECURRENCE_OCCURRENCES:
            raise HTTPException(422, "recurrence exceeds 1000 occurrences")
        index += 1
```

Use equivalent wall-clock generation for timed reminders while preserving DST
checks.

- [ ] **Step 2: Replace the API count loop**

Create `occurrence_dates` once and iterate them. Persist the user end date and the
derived `len(occurrence_dates)` on every reminder row.

- [ ] **Step 3: Add migration 0009**

Add nullable `recurrence_end_date`, expand recurrence count limit to 1000, and
backfill each series from:

```sql
MAX(COALESCE(due_date, (due_at AT TIME ZONE 'Europe/Madrid')::date))
```

grouped by `series_id`.

- [ ] **Step 4: Run backend tests**

Run: `cd backend && pytest tests/test_api.py -k recurrence -q`
Expected: PASS.

### Task 4: Replace count with end date in UI and demo API

**Files:**
- Modify: `frontend/src/components/ReminderDialog.tsx`
- Modify: `frontend/src/components/ReminderDialog.test.tsx`
- Modify: `frontend/src/api/demo.ts`
- Modify: `frontend/src/i18n.ts`

- [ ] **Step 1: Update the draft and form**

Replace the number input with:

```tsx
<input
  type="date"
  min={draft.due_date ?? draft.due_at?.slice(0, 10)}
  required
  value={draft.recurrence_end_date ?? ""}
  onChange={(event) =>
    setDraft({ ...draft, recurrence_end_date: event.target.value })
  }
/>
```

- [ ] **Step 2: Add `WEEKLY` option**

```tsx
<option value="WEEKLY">{t("repeatWeekly")}</option>
```

- [ ] **Step 3: Add frontend and demo tests**

Assert the submitted payload includes `recurrence_end_date`, excludes
`recurrence_count`, and creates occurrences through the inclusive date. Demo
generation throws an explicit error above 1000.

- [ ] **Step 4: Run frontend checks**

Run:

```bash
cd frontend
npm test -- --run src/components/ReminderDialog.test.tsx src/api/demo.test.ts
npm run typecheck
npm run lint
```

Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

Run:

```bash
git add backend frontend
git commit -m "feat: drive reminder recurrence by end date"
```

